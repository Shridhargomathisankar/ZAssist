export interface WavRecordingResult {
  wavBytes: Uint8Array;
  durationMs: number;
}

export const TARGET_SAMPLE_RATE = 16_000;

/**
 * Resamples mono Float32 PCM audio from sourceSampleRate to exact 16,000 Hz.
 * Uses box-averaging anti-aliased downsampling when sourceSampleRate > 16kHz.
 */
export function resampleTo16k(
  samples: Float32Array,
  sourceSampleRate: number,
): Float32Array {
  if (samples.length === 0 || sourceSampleRate <= 0) {
    return new Float32Array(0);
  }
  if (sourceSampleRate === TARGET_SAMPLE_RATE) {
    return samples;
  }

  const ratio = sourceSampleRate / TARGET_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(samples.length / ratio));
  const result = new Float32Array(outputLength);

  if (ratio > 1) {
    for (let i = 0; i < outputLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) {
        sum += samples[j];
      }
      result[i] = sum / (end - start);
    }
    return result;
  }

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(low + 1, samples.length - 1);
    const frac = srcIndex - low;
    result[i] = samples[low] * (1 - frac) + samples[high] * frac;
  }
  return result;
}

/**
 * Encodes 16kHz mono 16-bit signed PCM samples into a standard 44-byte RIFF/WAVE buffer.
 */
export function encodeWav16kMono(samples: Float32Array): Uint8Array {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, TARGET_SAMPLE_RATE, true); // SampleRate = 16000
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true); // ByteRate = 32000
  view.setUint16(32, 2, true); // BlockAlign = 2
  view.setUint16(34, 16, true); // BitsPerSample = 16
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function mergeChunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const merged = new Float32Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.length;
  }
  return merged;
}

function extractMonoFrame(inputBuffer: AudioBuffer): Float32Array {
  const ch0 = inputBuffer.getChannelData(0);
  if (inputBuffer.numberOfChannels <= 1) {
    return new Float32Array(ch0);
  }
  const mono = new Float32Array(ch0.length);
  const channels = inputBuffer.numberOfChannels;
  for (let c = 0; c < channels; c++) {
    const data = inputBuffer.getChannelData(c);
    for (let i = 0; i < mono.length; i++) {
      mono[i] += data[i] / channels;
    }
  }
  return mono;
}

/**
 * Captures true 16kHz mono 16-bit PCM WAV audio cleanly in Electron/Chromium,
 * supporting pause/resume, live audio level callbacks, and chunk draining.
 */
export class WavRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGainNode: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private startedAt = 0;
  private paused = false;
  private isStarting = false;
  private lastLevelSentAt = 0;

  get active(): boolean {
    return this.isStarting || this.audioCtx !== null;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  async start(onLevel?: (level: number) => void): Promise<void> {
    if (this.active) {
      throw new Error('A recording session is already active.');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not available.');
    }

    this.isStarting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      // Use native hardware sampleRate once and resample strictly once to 16kHz
      const audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const sourceNode = audioCtx.createMediaStreamSource(stream);
      const processorNode = audioCtx.createScriptProcessor(4096, 1, 1);
      const muteGainNode = audioCtx.createGain();
      muteGainNode.gain.value = 0;

      this.stream = stream;
      this.audioCtx = audioCtx;
      this.sourceNode = sourceNode;
      this.processorNode = processorNode;
      this.muteGainNode = muteGainNode;
      this.chunks = [];
      this.paused = false;
      this.startedAt = Date.now();

      processorNode.onaudioprocess = (event) => {
        if (this.paused) {
          onLevel?.(0);
          return;
        }
        const mono = extractMonoFrame(event.inputBuffer);
        this.chunks.push(mono);

        if (onLevel) {
          const now = Date.now();
          if (now - this.lastLevelSentAt >= 65) {
            this.lastLevelSentAt = now;
            let sumSquares = 0;
            for (let i = 0; i < mono.length; i++) {
              sumSquares += mono[i] * mono[i];
            }
            const rms = Math.sqrt(sumSquares / mono.length);
            onLevel(Math.min(1, rms * 5.0));
          }
        }
      };

      sourceNode.connect(processorNode);
      processorNode.connect(muteGainNode);
      muteGainNode.connect(audioCtx.destination);
    } catch (error) {
      this.cleanup();
      throw error;
    } finally {
      this.isStarting = false;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  drainChunk(): WavRecordingResult | null {
    if (!this.audioCtx || this.chunks.length === 0) {
      return null;
    }
    const merged = mergeChunks(this.chunks.splice(0, this.chunks.length));
    if (merged.length < this.audioCtx.sampleRate * 0.2) {
      return null;
    }
    const resampled = resampleTo16k(merged, this.audioCtx.sampleRate);
    return {
      wavBytes: encodeWav16kMono(resampled),
      durationMs: Math.round((resampled.length / TARGET_SAMPLE_RATE) * 1000),
    };
  }

  async stop(): Promise<WavRecordingResult> {
    if (!this.audioCtx) {
      this.cleanup();
      throw new Error('No active recording to stop.');
    }

    const durationMs = Math.max(0, Date.now() - this.startedAt);
    const sampleRate = this.audioCtx.sampleRate;
    const merged = mergeChunks(this.chunks);
    this.cleanup();

    if (durationMs < 250 || merged.length < sampleRate * 0.25) {
      throw new Error(
        'Recording was too short. Hold and speak for at least half a second.',
      );
    }

    const resampled = resampleTo16k(merged, sampleRate);
    return {
      wavBytes: encodeWav16kMono(resampled),
      durationMs,
    };
  }

  cleanup(): void {
    try {
      this.processorNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.muteGainNode?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      // Ignore
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
    }
    this.processorNode = null;
    this.muteGainNode = null;
    this.sourceNode = null;
    this.audioCtx = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.paused = false;
    this.isStarting = false;
  }
}
