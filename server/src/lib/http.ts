import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { badRequest } from './errors.js';
import { daysBetween } from './time.js';
import { zDate } from './validation.js';

/** Express 4 does not forward rejected promises; this does. */
export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => unknown): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

export function idParam(req: Request, name = 'id'): number {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) throw badRequest(`Invalid ${name}`);
  return id;
}

/** Parses ?from=&to= with sane defaults and an upper bound on span. */
export function rangeQuery(req: Request, defaults: { from: string; to: string }, maxDays = 400) {
  const q = z.object({ from: zDate.optional(), to: zDate.optional() }).parse(req.query);
  const from = q.from ?? defaults.from;
  const to = q.to ?? defaults.to;
  if (to < from) throw badRequest('"to" must be on or after "from"');
  if (daysBetween(from, to) > maxDays) throw badRequest(`Date range may not exceed ${maxDays} days`);
  return { from, to };
}

export function csvParam(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

/** Escapes LIKE wildcards in user search text. */
export const likeTerm = (s: string) => `%${s.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
