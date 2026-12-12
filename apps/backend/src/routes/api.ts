import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import multer from 'multer';
import { config, isGeminiConfigured, isSupabaseConfigured } from '../config.js';
import { AppError } from '../errors.js';
import {
  normalizeAudioMimeType,
  refineTranscript,
  SUPPORTED_AUDIO_MIME_TYPES,
  transcribeAudio,
  type TranscriptionResult,
} from '../services/gemini.js';
import {
  listTranscriptNotes,
  saveTranscriptNote,
  type TranscriptNote,
} from '../services/supabase.js';

export interface ApiDependencies {
  transcribeAudio: (audioBuffer: Buffer, mimeType: string) => Promise<TranscriptionResult>;
  refineTranscript: (transcript: string) => Promise<string>;
  saveTranscriptNote: (input: {
    originalTranscript: string;
    refinedTranscript?: string | null;
    language?: string | null;
  }) => Promise<TranscriptNote>;
  listTranscriptNotes: (limit?: number) => Promise<TranscriptNote[]>;
  isGeminiConfigured: () => boolean;
  isSupabaseConfigured: () => boolean;
}

const defaultDeps: ApiDependencies = {
  transcribeAudio,
  refineTranscript,
  saveTranscriptNote,
  listTranscriptNotes,
  isGeminiConfigured,
  isSupabaseConfigured,
};

const MAX_TEXT_LENGTH = 50_000;

/**
 * Wraps async route handlers so thrown errors flow into Express error middleware.
 */
function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    void fn(req, res, next).catch(next);
  };
}

function createAudioUpload() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxAudioBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const normalized = normalizeAudioMimeType(file.mimetype);
      if (!SUPPORTED_AUDIO_MIME_TYPES.has(normalized)) {
        cb(
          new AppError(
            `Unsupported audio MIME type "${file.mimetype || 'unknown'}".`,
            400,
          ),
        );
        return;
      }
      cb(null, true);
    },
  });
}

/**
 * Builds the /api router with all ZAssist endpoints.
 */
export function createApiRouter(deps: ApiDependencies = defaultDeps): Router {
  const router = express.Router();
  const upload = createAudioUpload();

  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'zassist-backend',
      timestamp: new Date().toISOString(),
      geminiConfigured: deps.isGeminiConfigured(),
      geminiModel: config.geminiModel,
      supabaseConfigured: deps.isSupabaseConfigured(),
    });
  });

  router.post(
    '/transcribe',
    upload.single('audio'),
    asyncHandler(async (req, res) => {
      const file = req.file;
      if (!file) {
        throw new AppError(
          'No audio file uploaded. Send multipart form-data with field "audio".',
          400,
        );
      }

      if (!file.buffer || file.buffer.byteLength < 100) {
        throw new AppError(
          'Recorded audio is empty or too short. Please record again.',
          400,
        );
      }

      const result = await deps.transcribeAudio(file.buffer, file.mimetype);
      res.json({
        transcript: result.transcript,
        language: result.language,
      });
    }),
  );

  router.post(
    '/refine',
    asyncHandler(async (req, res) => {
      const body = req.body as { transcript?: unknown } | undefined;
      const transcript =
        typeof body?.transcript === 'string' ? body.transcript.trim() : '';

      if (!transcript) {
        throw new AppError('Field "transcript" must be a non-empty string.', 400);
      }
      if (transcript.length > MAX_TEXT_LENGTH) {
        throw new AppError(
          `Transcript exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`,
          400,
        );
      }

      const refinedTranscript = await deps.refineTranscript(transcript);
      res.json({
        originalTranscript: transcript,
        refinedTranscript,
      });
    }),
  );

  router.post(
    '/notes',
    asyncHandler(async (req, res) => {
      const body = req.body as
        | {
            originalTranscript?: unknown;
            refinedTranscript?: unknown;
            language?: unknown;
          }
        | undefined;

      const originalTranscript =
        typeof body?.originalTranscript === 'string'
          ? body.originalTranscript.trim()
          : '';

      if (!originalTranscript) {
        throw new AppError(
          'Field "originalTranscript" must be a non-empty string.',
          400,
        );
      }
      if (originalTranscript.length > MAX_TEXT_LENGTH) {
        throw new AppError(
          `originalTranscript exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`,
          400,
        );
      }

      const refinedTranscript =
        typeof body?.refinedTranscript === 'string'
          ? body.refinedTranscript.trim() || null
          : null;
      if (refinedTranscript && refinedTranscript.length > MAX_TEXT_LENGTH) {
        throw new AppError(
          `refinedTranscript exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`,
          400,
        );
      }

      const language =
        typeof body?.language === 'string' ? body.language.trim() || null : null;

      const note = await deps.saveTranscriptNote({
        originalTranscript,
        refinedTranscript,
        language,
      });

      res.status(201).json({ note });
    }),
  );

  router.get(
    '/notes',
    asyncHandler(async (req, res) => {
      const rawLimit = req.query.limit;
      const parsedLimit =
        typeof rawLimit === 'string' && rawLimit.trim() ? Number(rawLimit) : 20;

      if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
        throw new AppError('Query parameter "limit" must be a positive integer.', 400);
      }

      const notes = await deps.listTranscriptNotes(parsedLimit);
      res.json({ notes });
    }),
  );

  return router;
}
