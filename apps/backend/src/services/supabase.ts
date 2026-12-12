import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config, isSupabaseConfigured } from '../config.js';
import { AppError, toSafeErrorMessage } from '../errors.js';

export interface TranscriptNote {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
}

interface TranscriptNoteRow {
  id: string;
  original_transcript: string;
  refined_transcript: string | null;
  language: string | null;
  created_at: string;
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

function getSupabaseClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new AppError(
      'Supabase is not configured on the backend. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.',
      503,
    );
  }

  const keySignature = `${config.supabaseUrl}::${config.supabaseServiceRoleKey}`;
  if (!cachedClient || cachedKey !== keySignature) {
    cachedClient = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedKey = keySignature;
  }
  return cachedClient;
}

function mapRowToNote(row: TranscriptNoteRow): TranscriptNote {
  return {
    id: row.id,
    originalTranscript: row.original_transcript,
    refinedTranscript: row.refined_transcript,
    language: row.language,
    createdAt: row.created_at,
  };
}

/**
 * Inserts a new transcript note into Supabase PostgreSQL.
 */
export async function saveTranscriptNote(input: {
  originalTranscript: string;
  refinedTranscript?: string | null;
  language?: string | null;
}): Promise<TranscriptNote> {
  const original = input.originalTranscript.trim();
  if (!original) {
    throw new AppError('originalTranscript is required.', 400);
  }

  const refined = input.refinedTranscript?.trim() || null;
  const language = input.language?.trim() || null;

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('transcript_notes')
    .insert({
      original_transcript: original,
      refined_transcript: refined,
      language,
    })
    .select('id, original_transcript, refined_transcript, language, created_at')
    .single<TranscriptNoteRow>();

  if (error || !data) {
    throw new AppError(
      toSafeErrorMessage(error?.message, 'Failed to save transcript to Supabase.'),
      502,
    );
  }

  return mapRowToNote(data);
}

/**
 * Retrieves recent transcript notes ordered newest-first.
 */
export async function listTranscriptNotes(limit = 20): Promise<TranscriptNote[]> {
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 50);
  const supabase = getSupabaseClient();

  const { data, error } = await supabase
    .from('transcript_notes')
    .select('id, original_transcript, refined_transcript, language, created_at')
    .order('created_at', { ascending: false })
    .limit(safeLimit)
    .returns<TranscriptNoteRow[]>();

  if (error || !data) {
    throw new AppError(
      toSafeErrorMessage(error?.message, 'Failed to load transcript history from Supabase.'),
      502,
    );
  }

  return data.map(mapRowToNote);
}
