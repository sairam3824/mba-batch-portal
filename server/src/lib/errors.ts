import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, details);
export const unauthorized = (msg = 'Authentication required') => new HttpError(401, msg);
export const forbidden = (msg = 'You do not have permission to perform this action') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(notFound('Route not found'));

const PG_ERRORS: Record<string, [number, string]> = {
  '23505': [409, 'That entry already exists'],
  '23503': [409, 'The change refers to a record that no longer exists'],
  '23514': [400, 'The value is not allowed'],
  '23502': [400, 'A required value is missing'],
  '22P02': [400, 'Invalid value'],
  '22001': [400, 'A value is too long'],
  '40001': [409, 'Another change happened at the same time. Please retry.'],
  '40P01': [409, 'Another change happened at the same time. Please retry.'],
  '57014': [503, 'The request took too long. Please try again.'],
  '53300': [503, 'The database is busy. Please try again.'],
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON body' });
    return;
  }
  // PostgreSQL error classes (https://www.postgresql.org/docs/current/errcodes-appendix.html)
  const pg = PG_ERRORS[err?.code as string];
  if (pg) {
    if (pg[0] >= 500) console.error(`[db] ${req.method} ${req.originalUrl}`, err?.message);
    res.status(pg[0]).json({ error: pg[1] });
    return;
  }
  if (/timeout|ECONNREFUSED|ENOTFOUND|Connection terminated/i.test(String(err?.message))) {
    console.error(`[db] ${req.method} ${req.originalUrl}`, err?.message);
    res.status(503).json({ error: 'The database is temporarily unavailable. Please try again.' });
    return;
  }
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: 'Internal server error' });
};
