/**
 * Application error with explicit HTTP status code for safe API error responses.
 */
export class AppError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
  }
}

/**
 * Normalizes unknown errors into user-safe messages without exposing secrets.
 */
export function toSafeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof AppError) {
    return err.message;
  }

  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (!raw) {
    return fallback;
  }

  // Strip potential API key / bearer token fragments from upstream error strings.
  const sanitized = raw
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]')
    .replace(/sb_(?:secret|publishable)_[0-9A-Za-z_-]+/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED_TOKEN]');

  return sanitized.slice(0, 300) || fallback;
}
