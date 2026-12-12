import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load apps/backend/.env first if present, then fall back to repository root .env
const candidateEnvPaths = [
  path.resolve(__dirname, '../.env'),
  path.resolve(__dirname, '../../../.env'),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function parseOrigins(raw: string | undefined): string[] {
  if (!raw) {
    return ['http://localhost:3001', 'http://localhost:5173'];
  }
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function normalizeSupabaseUrl(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

export const config = {
  port: parsePositiveInt(process.env.PORT, 3001),
  requestTimeoutMs: parsePositiveInt(process.env.REQUEST_TIMEOUT_MS, 30000),
  geminiApiKey: (process.env.GEMINI_API_KEY ?? '').trim(),
  geminiModel: (process.env.GEMINI_MODEL ?? 'gemini-3-flash-preview').trim() || 'gemini-3-flash-preview',
  supabaseUrl: normalizeSupabaseUrl(process.env.SUPABASE_URL),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
  allowedOrigins: parseOrigins(process.env.ALLOWED_ORIGINS),
  allowAllChromeExtensions:
    (process.env.ALLOW_ALL_CHROME_EXTENSIONS ?? 'true').toLowerCase() !== 'false',
  maxAudioBytes: 15 * 1024 * 1024, // 15 MB inline audio safety cap
};

export function isGeminiConfigured(): boolean {
  return Boolean(
    config.geminiApiKey &&
      config.geminiApiKey !== 'your_gemini_api_key_here',
  );
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    config.supabaseUrl &&
      config.supabaseServiceRoleKey &&
      !config.supabaseUrl.includes('your-project-ref') &&
      config.supabaseServiceRoleKey !== 'your_supabase_service_role_key_here',
  );
}
