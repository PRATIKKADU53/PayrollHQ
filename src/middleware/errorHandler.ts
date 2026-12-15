import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger, sanitizeLogText } from '../logger';

interface ErrorWithStatus extends Error {
  statusCode?: number;
  status?: number;
}

export function errorHandler(err: ErrorWithStatus, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of err.issues) {
      const path = issue.path.join('.');
      if (!fieldErrors[path]) fieldErrors[path] = [];
      fieldErrors[path].push(issue.message);
    }
    res.status(400).json({ error: 'Validation failed', details: fieldErrors });
    return;
  }

  const statusCode = err.statusCode || err.status || 500;
  const message = statusCode === 500 && !err.message ? 'Internal server error' : err.message;

  if (statusCode === 500) {
    logger.error({ err: { message: sanitizeLogText(err.message || '') }, path: req.path, method: req.method }, 'Unhandled server error');
  } else {
    logger.warn({ err: { message: sanitizeLogText(err.message || '') }, path: req.path, method: req.method }, 'Request error');
  }

  res.status(statusCode).json({ error: sanitizeLogText(message) });
}
