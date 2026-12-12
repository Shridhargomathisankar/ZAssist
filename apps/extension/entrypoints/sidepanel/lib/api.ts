export interface HealthResponse {
  ok: boolean;
  service: string;
  timestamp: string;
  geminiConfigured: boolean;
  geminiModel: string;
  supabaseConfigured: boolean;
}

export interface TranscribeResponse {
  transcript: string;
  language: string | null;
}

export interface RefineResponse {
  originalTranscript: string;
  refinedTranscript: string;
}

export interface TranscriptNote {
  id: string;
  originalTranscript: string;
  refinedTranscript: string | null;
  language: string | null;
  createdAt: string;
}

const DEFAULT_API_BASE_URL = 'http://localhost:3001';
const REQUEST_TIMEOUT_MS = 35_000;

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  return (configured || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? ((await response.json()) as Record<string, unknown>) : null;

    if (!response.ok) {
      const serverError =
        typeof payload?.error === 'string' && payload.error.trim()
          ? payload.error
          : `Request failed (${response.status}).`;
      throw new Error(serverError);
    }

    if (!payload) {
      throw new Error('Unexpected non-JSON response from ZAssist backend.');
    }

    return payload as unknown as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Request timed out. Please check your connection and try again.');
    }
    if (error instanceof TypeError) {
      throw new Error(
        `Cannot reach ZAssist backend at ${baseUrl}. Make sure the backend server is running.`,
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function checkHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health', { method: 'GET' });
}

export function transcribeAudio(
  audioBlob: Blob,
  mimeType: string,
): Promise<TranscribeResponse> {
  const ext = mimeType.includes('mp4')
    ? 'm4a'
    : mimeType.includes('ogg')
      ? 'ogg'
      : mimeType.includes('wav')
        ? 'wav'
        : 'webm';

  const formData = new FormData();
  formData.append('audio', audioBlob, `recording.${ext}`);

  return requestJson<TranscribeResponse>('/api/transcribe', {
    method: 'POST',
    body: formData,
  });
}

export function refineTranscript(transcript: string): Promise<RefineResponse> {
  return requestJson<RefineResponse>('/api/refine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript }),
  });
}

export async function saveNote(input: {
  originalTranscript: string;
  refinedTranscript?: string | null;
  language?: string | null;
}): Promise<TranscriptNote> {
  const res = await requestJson<{ note: TranscriptNote }>('/api/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return res.note;
}

export async function fetchNotes(limit = 15): Promise<TranscriptNote[]> {
  const res = await requestJson<{ notes: TranscriptNote[] }>(
    `/api/notes?limit=${encodeURIComponent(String(limit))}`,
    { method: 'GET' },
  );
  return res.notes;
}
