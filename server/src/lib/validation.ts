import { z } from 'zod';
import { isValidDate } from './time.js';

export const zDate = z.string().refine(isValidDate, 'Must be a valid date (YYYY-MM-DD)');
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Must be a time in HH:MM (24h)');
export const zText = (max: number) => z.string().trim().min(1, 'Required').max(max);
export const zOptText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));
export const zId = z.coerce.number().int().positive();
