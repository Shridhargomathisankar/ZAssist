import { GoogleGenAI } from '@google/genai';
import { config, isGeminiConfigured } from '../config.js';
import { AppError, toSafeErrorMessage } from '../errors.js';

export const SUPPORTED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mp3',
  'audio/mpeg',
  'audio/mpga',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/ogg',
  'audio/flac',
]);

export interface TranscriptionResult {
  transcript: string;
  language: string | null;
}

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new AppError(
      'Gemini API is not configured on the backend. Set GEMINI_API_KEY in .env.',
      503,
    );
  }
  if (!cachedClient || cachedApiKey !== config.geminiApiKey) {
    cachedClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
    cachedApiKey = config.geminiApiKey;
  }
  return cachedClient;
}

/**
 * Strips codec parameters (e.g. "audio/webm;codecs=opus" -> "audio/webm")
 * and maps common browser audio aliases to Gemini-supported MIME types.
 */
export function normalizeAudioMimeType(rawMimeType: string | undefined): string {
  const base = (rawMimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/x-wav' || base === 'audio/wave') {
    return 'audio/wav';
  }
  if (base === 'audio/mpga') {
    return 'audio/mpeg';
  }
  if (base === 'audio/x-m4a') {
    return 'audio/m4a';
  }
  return base;
}

/**
 * Runs a Gemini call with an AbortSignal timeout and safe error translation.
 */
async function withGeminiTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  failureMessage: string,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), config.requestTimeoutMs);

  try {
    return await operation(controller.signal);
  } catch (err) {
    if (controller.signal.aborted) {
      throw new AppError('Gemini request timed out. Please try again.', 504);
    }
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(toSafeErrorMessage(err, failureMessage), 502);
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseTranscriptionPayload(rawText: string): TranscriptionResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { transcript: '', language: null };
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      transcript?: unknown;
      language?: unknown;
    };
    const transcript =
      typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
    const language =
      typeof parsed.language === 'string' && parsed.language.trim()
        ? parsed.language.trim()
        : null;
    return { transcript, language };
  } catch {
    // Fallback if model returned plain text instead of JSON.
    return { transcript: trimmed, language: null };
  }
}

/**
 * Transcribes spoken audio verbatim using Google Gemini multimodal audio input.
 */
export async function transcribeAudio(
  audioBuffer: Buffer,
  rawMimeType: string,
): Promise<TranscriptionResult> {
  const mimeType = normalizeAudioMimeType(rawMimeType);
  if (!SUPPORTED_AUDIO_MIME_TYPES.has(mimeType)) {
    throw new AppError(
      `Unsupported audio format "${rawMimeType || 'unknown'}". Supported formats: WebM, WAV, MP3, M4A, AAC, OGG, FLAC.`,
      400,
    );
  }

  if (audioBuffer.byteLength < 100) {
    throw new AppError(
      'Audio recording is too short or empty. Please record for at least a moment.',
      400,
    );
  }

  const ai = getGeminiClient();
  const base64Audio = audioBuffer.toString('base64');

  const prompt = [
    'Transcribe the spoken words in this audio recording verbatim.',
    'Keep the speaker’s original wording without rewriting, summarizing, or adding commentary.',
    'If the audio contains no intelligible speech or only silence/noise, return an empty string for transcript.',
    'Return ONLY a JSON object with this exact shape: {"transcript": string, "language": string | null}.',
    'Set "language" to the primary spoken language name or ISO code (for example "en"), or null if unclear.',
  ].join(' ');

  const response = await withGeminiTimeout(
    (signal) =>
      ai.models.generateContent({
        model: config.geminiModel,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: base64Audio,
                },
              },
            ],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          abortSignal: signal,
        },
      }),
    'Failed to transcribe audio with Gemini.',
  );

  const result = parseTranscriptionPayload(response.text ?? '');
  if (!result.transcript) {
    throw new AppError(
      'No intelligible speech was detected in the recording. Please try again.',
      422,
    );
  }

  return result;
}

/**
 * Refines a raw speech transcript for grammar, punctuation, and clarity
 * while preserving the user's meaning, tone, names, and technical terms.
 */
export async function refineTranscript(originalTranscript: string): Promise<string> {
  const cleanedInput = originalTranscript.trim();
  if (!cleanedInput) {
    throw new AppError('Transcript text cannot be empty.', 400);
  }

  const ai = getGeminiClient();
  const prompt = [
    'Clean up the following dictated transcript for ready-to-send writing.',
    'Requirements:',
    '- Correct grammar and spelling.',
    '- Add natural punctuation and capitalization.',
    '- Remove filler words or accidental repetition only when it clearly improves clarity.',
    '- Strictly preserve the original meaning, intent, technical terms, product names, and proper nouns.',
    '- Do not summarize, expand, or add new information.',
    '- Return ONLY the refined text with no surrounding quotes or explanations.',
    '',
    'Original transcript:',
    cleanedInput,
  ].join('\n');

  const response = await withGeminiTimeout(
    (signal) =>
      ai.models.generateContent({
        model: config.geminiModel,
        contents: prompt,
        config: {
          temperature: 0.1,
          abortSignal: signal,
        },
      }),
    'Failed to refine transcript with Gemini.',
  );

  const refined = (response.text ?? '').trim();
  if (!refined) {
    throw new AppError('Gemini returned an empty refinement result.', 502);
  }

  return refined;
}
