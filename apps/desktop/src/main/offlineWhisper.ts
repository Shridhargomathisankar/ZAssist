import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

const execFileAsync = promisify(execFile);

const SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
const SILENCE_RMS_THRESHOLD = 0.002;
const CHUNK_SECONDS = 25;
const OVERLAP_SECONDS = 0.5;
const CHUNK_BYTES = CHUNK_SECONDS * SAMPLE_RATE * BYTES_PER_SAMPLE;
const STEP_BYTES = Math.round(
  (CHUNK_SECONDS - OVERLAP_SECONDS) * SAMPLE_RATE * BYTES_PER_SAMPLE,
);

export interface WhisperPaths {
  binPath: string;
  modelPath: string;
}

/**
 * Resolves bundled whisper-cli.exe and ggml-tiny.en.bin
 * in both dev and packaged builds.
 */
export function resolveWhisperPaths(): WhisperPaths {
  const baseDir = app.isPackaged
    ? path.join(process.resourcesPath, 'bin')
    : path.resolve(__dirname, '../../resources/bin');

  return {
    binPath: path.join(baseDir, 'whisper-cli.exe'),
    modelPath: path.join(baseDir, 'ggml-tiny.en.bin'),
  };
}

export function isOfflineWhisperReady(): boolean {
  const { binPath, modelPath } = resolveWhisperPaths();
  return fs.existsSync(binPath) && fs.existsSync(modelPath);
}

/**
 * Computes normalized 16-bit signed PCM RMS energy in [0, 1].
 */
export function computePcmRms(pcmData: Buffer): number {
  const sampleCount = Math.floor(pcmData.byteLength / BYTES_PER_SAMPLE);
  if (sampleCount <= 0) return 0;

  let sumSquares = 0;
  for (let i = 0; i + 1 < pcmData.byteLength; i += 2) {
    const sample = pcmData.readInt16LE(i) / 32768;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / sampleCount);
}

function cleanWhisperOutput(stdout: string): string {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    // Strip timestamps if present
    .map((line) => line.replace(/^\[[\d:.]+\s*-->\s*[\d:.]+\]\s*/g, ''))
    // Strip any bracketed or parenthesized Whisper non-speech hallucinations
    .map((line) => line.replace(/\[[^\]]{1,48}\]/g, '').trim())
    .map((line) =>
      line
        .replace(
          /\((?:music|silence|applause|laughter|inaudible|noise|blank|sigh|cough)[^)]*\)/gi,
          '',
        )
        .trim(),
    )
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildWav16kHeader(pcmByteLength: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmByteLength, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * BYTES_PER_SAMPLE, 28);
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmByteLength, 40);
  return header;
}

function extractWavPcmData(wavBuffer: Buffer): Buffer | null {
  if (
    wavBuffer.byteLength < 44 ||
    wavBuffer.toString('ascii', 0, 4) !== 'RIFF' ||
    wavBuffer.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return null;
  }

  let offset = 12;
  while (offset + 8 <= wavBuffer.byteLength) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    if (chunkId === 'data') {
      const start = offset + 8;
      const end = Math.min(wavBuffer.byteLength, start + chunkSize);
      return wavBuffer.subarray(start, end);
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  return wavBuffer.subarray(44);
}

function mergeSegmentWithOverlap(accumulated: string, nextSegment: string): string {
  const cleanNext = nextSegment.trim();
  if (!cleanNext) return accumulated;
  if (!accumulated.trim()) return cleanNext;

  const normalizeToken = (w: string) => w.toLowerCase().replace(/^[^\w]+|[^\w]+$/g, '');
  const prevWords = accumulated.trim().split(/\s+/);
  const nextWords = cleanNext.split(/\s+/);
  const maxOverlap = Math.min(4, prevWords.length, nextWords.length);

  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    let matches = true;
    for (let i = 0; i < overlap; i++) {
      const a = normalizeToken(prevWords[prevWords.length - overlap + i]);
      const b = normalizeToken(nextWords[i]);
      if (!a || a !== b) {
        matches = false;
        break;
      }
    }
    if (matches) {
      const remainder = nextWords.slice(overlap).join(' ');
      return remainder ? `${accumulated.trim()} ${remainder}` : accumulated.trim();
    }
  }

  return `${accumulated.trim()} ${cleanNext}`;
}

async function runWhisperOnWavFile(
  binPath: string,
  modelPath: string,
  wavBuffer: Buffer,
): Promise<string> {
  const tempWav = path.join(
    app.getPath('temp'),
    `zassist-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );

  try {
    await fs.promises.writeFile(tempWav, wavBuffer);

    const { stdout } = await execFileAsync(
      binPath,
      ['-m', modelPath, '-f', tempWav, '-nt', '-np', '-l', 'en', '-t', '4'],
      {
        cwd: path.dirname(binPath),
        timeout: 90_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
    );

    return cleanWhisperOutput(stdout);
  } finally {
    await fs.promises.unlink(tempWav).catch(() => {});
  }
}

/**
 * Transcribes 16kHz mono WAV audio offline using bundled whisper-cli.exe.
 * Rejects silent audio before invoking Whisper to prevent hallucinations,
 * and slices recordings >25s into sequential 25s chunks (0.5s overlap).
 */
export async function transcribeWavOffline(wavBuffer: Buffer): Promise<string> {
  if (wavBuffer.byteLength < 512) {
    throw new Error('Recording is too short or empty. Please speak a little longer.');
  }

  const { binPath, modelPath } = resolveWhisperPaths();
  if (!fs.existsSync(binPath)) {
    throw new Error(`Offline Whisper binary not found at ${binPath}`);
  }
  if (!fs.existsSync(modelPath)) {
    throw new Error(`Offline Whisper model not found at ${modelPath}`);
  }

  const pcmData = extractWavPcmData(wavBuffer);
  if (pcmData) {
    const rms = computePcmRms(pcmData);
    if (rms < SILENCE_RMS_THRESHOLD) {
      return '';
    }
  }

  if (!pcmData || pcmData.byteLength <= CHUNK_BYTES) {
    return runWhisperOnWavFile(binPath, modelPath, wavBuffer);
  }

  let combined = '';
  for (let offset = 0; offset < pcmData.byteLength; offset += STEP_BYTES) {
    const slice = pcmData.subarray(
      offset,
      Math.min(pcmData.byteLength, offset + CHUNK_BYTES),
    );
    if (slice.byteLength < SAMPLE_RATE * BYTES_PER_SAMPLE * 0.25) {
      break;
    }

    if (computePcmRms(slice) >= SILENCE_RMS_THRESHOLD) {
      const chunkWav = Buffer.concat([buildWav16kHeader(slice.byteLength), slice]);
      const segmentText = await runWhisperOnWavFile(binPath, modelPath, chunkWav);
      combined = mergeSegmentWithOverlap(combined, segmentText);
    }

    if (offset + CHUNK_BYTES >= pcmData.byteLength) {
      break;
    }
  }

  return combined.trim();
}
