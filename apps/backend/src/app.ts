import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { config } from './config.js';
import { AppError, toSafeErrorMessage } from './errors.js';
import { createApiRouter, type ApiDependencies } from './routes/api.js';

function isAllowedOrigin(origin: string | undefined): boolean {
  // Allow non-browser / CLI tools and packaged Electron file:// renderer (Origin: null)
  if (!origin || origin === 'null') {
    return true;
  }
  if (config.allowedOrigins.includes(origin)) {
    return true;
  }
  if (config.allowAllChromeExtensions && origin.startsWith('chrome-extension://')) {
    return true;
  }
  return false;
}

/**
 * Creates the Express application with CORS, request timeouts, JSON parsing,
 * API routes, and centralized error handling.
 */
export function createApp(deps?: ApiDependencies): Express {
  const app = express();

  app.disable('x-powered-by');

  app.use(
    cors({
      origin: (origin, callback) => {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(`Origin "${origin}" is not allowed by CORS.`, 403));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
    }),
  );

  app.use(express.json({ limit: '1mb' }));

  // Enforce a response timeout on all incoming API requests.
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setTimeout(config.requestTimeoutMs + 2000, () => {
      if (!res.headersSent) {
        res.status(504).json({
          error: 'Request timed out while waiting for the server.',
        });
      }
    });
    next();
  });

  app.use('/api', createApiRouter(deps));

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      const message =
        err.code === 'LIMIT_FILE_SIZE'
          ? `Audio file is too large. Maximum allowed size is ${Math.round(config.maxAudioBytes / (1024 * 1024))} MB.`
          : err.message;
      res.status(status).json({ error: message });
      return;
    }

    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }

    const message = toSafeErrorMessage(err, 'Internal server error.');
    res.status(500).json({ error: message });
  });

  return app;
}
