import { z } from 'zod';
import { one, type DB, type Queryable } from '../db/index.js';
import { audit, type AuditCtx } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { addDays, dayOfWeek, daysBetween } from '../lib/time.js';
import { zDate, zOptText, zText, zTime } from '../lib/validation.js';
import {
  ACTIVITY_LABELS,
  ACTIVITY_TO_CATEGORY,
  ACTIVITY_TYPES,
  CLASS_TYPES,
  type ActivityType,
  type ClassStatus,
  type ClassType,
} from '../shared/constants.js';

export interface ClassRow {
  id: number;
  series_id: number | null;
  course_name: string;
  course_code: string;
  faculty: string;
  date: string;
  start_time: string;
  end_time: string;
  venue: string;
  class_type: ClassType;
  topic: string | null;
  notes: string | null;
  activity_type: ActivityType | null;
  activity_description: string | null;
  status: ClassStatus;
  status_reason: string | null;
  original_date: string | null;
  original_start_time: string | null;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
  version: number;
}

// ---- Validation -------------------------------------------------------------

const classFields = {
  course_name: zText(200),
  course_code: zText(40).transform((s) => s.toUpperCase()),
  faculty: zText(200),
  start_time: zTime,
  end_time: zTime,
  venue: zText(120),
  class_type: z.enum(CLASS_TYPES).default('lecture'),
  topic: zOptText(1000),
  notes: zOptText(2000),
  activity_type: z.enum(ACTIVITY_TYPES).nullish().transform((v) => v ?? null),
  activity_description: zOptText(4000),
};

const timeOrder = (v: { start_time: string; end_time: string }) => v.end_time > v.start_time;
const timeOrderMsg = { message: 'End time must be after start time', path: ['end_time'] };

export const classInputSchema = z.object({ ...classFields, date: zDate }).refine(timeOrder, timeOrderMsg);
export type ClassInput = z.infer<typeof classInputSchema>;

export const classUpdateSchema = z
  .object({
    ...classFields,
    date: zDate,
    /** Optimistic concurrency: reject if the row changed since the client loaded it. */
    version: z.number().int().positive().optional(),
    /** For recurring classes: also apply shared fields to later classes in the series. */
    scope: z.enum(['single', 'future']).default('single'),
  })
  .refine(timeOrder, timeOrderMsg);
export type ClassUpdate = z.infer<typeof classUpdateSchema>;

export const rescheduleSchema = z
  .object({ date: zDate, start_time: zTime, end_time: zTime, venue: zOptText(120), reason: zOptText(500) })
  .refine(timeOrder, timeOrderMsg);

export const seriesInputSchema = z
  .object({
    ...classFields,
    start_date: zDate,
    end_date: zDate,
    days_of_week: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one weekday').max(7),
    skip_dates: z.array(zDate).max(200).default([]),
  })
  .refine(timeOrder, timeOrderMsg)
  .refine((v) => v.end_date >= v.start_date, { message: 'End date must be on or after start date', path: ['end_date'] })
  .refine((v) => daysBetween(v.start_date, v.end_date) <= 366, { message: 'A recurring series can span at most one year', path: ['end_date'] });
export type SeriesInput = z.infer<typeof seriesInputSchema>;

// ---- Helpers ----------------------------------------------------------------

export async function getClass(q: Queryable, id: number): Promise<ClassRow> {
  const row = await one<ClassRow>(q, 'SELECT * FROM classes WHERE id = $1', [id]);
  if (!row) throw notFound('Class not found');
  return row;
}

const describe = (c: Pick<ClassRow, 'course_code' | 'course_name' | 'date' | 'start_time'>) =>
  `${c.course_code} ${c.course_name} on ${c.date} ${c.start_time}`;

/** Non-cancelled classes on the same date whose time ranges overlap. */
export function findOverlaps(q: Queryable, c: { id?: number; date: string; start_time: string; end_time: string }) {
  return q.query<Pick<ClassRow, 'id' | 'course_code' | 'course_name' | 'start_time' | 'end_time' | 'venue'>>(
    `SELECT id, course_code, course_name, start_time, end_time, venue FROM classes
     WHERE date = $1 AND status <> 'cancelled' AND start_time < $2 AND end_time > $3 AND id <> $4
     ORDER BY start_time`,
    [c.date, c.end_time, c.start_time, c.id ?? -1],
  );
}

const SYNC_FIELDS = ['title', 'category', 'date', 'start_time', 'end_time', 'course_code', 'course_name', 'description', 'status'] as const;

/**
 * Keeps the Important Dates entry for a class in lock-step with the class.
 *  - activity present  -> upsert exactly one linked entry (UNIQUE class_id)
 *  - activity removed  -> linked entry deleted
 *  - class cancelled   -> linked entry marked cancelled
 *  - class deleted     -> entry removed by ON DELETE CASCADE
 * Must run inside the same transaction as the class mutation.
 */
export async function syncImportantDate(q: Queryable, cls: ClassRow, ctx: AuditCtx) {
  const existing = await one(q, 'SELECT * FROM important_dates WHERE class_id = $1', [cls.id]);

  if (!cls.activity_type) {
    if (existing) {
      await q.query('DELETE FROM important_dates WHERE id = $1', [existing.id]);
      await audit(q, ctx, {
        entity: 'important_date',
        id: existing.id as number,
        action: 'auto_delete',
        summary: `Removed "${existing.title}" (activity removed from class)`,
        before: existing,
      });
    }
    return;
  }

  const data = {
    title: `${ACTIVITY_LABELS[cls.activity_type]}: ${cls.course_name}`,
    category: ACTIVITY_TO_CATEGORY[cls.activity_type],
    date: cls.date,
    start_time: cls.start_time,
    end_time: cls.end_time,
    course_code: cls.course_code,
    course_name: cls.course_name,
    description: cls.activity_description,
    status: cls.status === 'cancelled' ? 'cancelled' : 'active',
  };
  if (existing && SYNC_FIELDS.every((k) => existing[k] === data[k])) return;

  const actor = ctx.actor?.id ?? null;
  const after = await one(
    q,
    `INSERT INTO important_dates
       (class_id, title, category, date, start_time, end_time, course_code, course_name, description, status, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
     ON CONFLICT (class_id) DO UPDATE SET
       title = EXCLUDED.title, category = EXCLUDED.category, date = EXCLUDED.date,
       start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time,
       course_code = EXCLUDED.course_code, course_name = EXCLUDED.course_name,
       description = EXCLUDED.description, status = EXCLUDED.status,
       updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING *`,
    [cls.id, ...SYNC_FIELDS.map((k) => data[k]), actor],
  );
  await audit(q, ctx, {
    entity: 'important_date',
    id: after!.id as number,
    action: existing ? 'auto_update' : 'auto_create',
    summary: `${existing ? 'Synced' : 'Added'} "${after!.title}" on ${after!.date} from class`,
    before: existing,
    after,
  });
}

const INSERT_COLS = [
  'series_id', 'course_name', 'course_code', 'faculty', 'date', 'start_time', 'end_time', 'venue', 'class_type', 'topic', 'notes',
  'activity_type', 'activity_description', 'created_by', 'updated_by',
] as const;

async function insertClass(q: Queryable, input: ClassInput, ctx: AuditCtx, seriesId: number | null): Promise<ClassRow> {
  const values: Record<(typeof INSERT_COLS)[number], unknown> = {
    ...input,
    activity_description: input.activity_type ? input.activity_description : null,
    series_id: seriesId,
    created_by: ctx.actor?.id ?? null,
    updated_by: ctx.actor?.id ?? null,
  };
  const row = (await one<ClassRow>(
    q,
    `INSERT INTO classes (${INSERT_COLS.join(', ')}) VALUES (${INSERT_COLS.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    INSERT_COLS.map((c) => values[c]),
  ))!;
  await syncImportantDate(q, row, ctx);
  return row;
}

/** Column names come only from the validated schemas above, never from raw input. */
async function writeClass(q: Queryable, id: number, patch: Partial<ClassRow>, ctx: AuditCtx): Promise<ClassRow> {
  const cols = Object.keys(patch) as (keyof ClassRow)[];
  if (cols.length === 0) return getClass(q, id);
  const set = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
  const row = await one<ClassRow>(
    q,
    `UPDATE classes SET ${set}, updated_by = $${cols.length + 1}, updated_at = now(), version = version + 1
     WHERE id = $${cols.length + 2} RETURNING *`,
    [...cols.map((c) => patch[c]), ctx.actor?.id ?? null, id],
  );
  if (!row) throw notFound('Class not found');
  await syncImportantDate(q, row, ctx);
  return row;
}

// ---- Commands ---------------------------------------------------------------

export function createClass(db: DB, input: ClassInput, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const row = await insertClass(q, input, ctx, null);
    await audit(q, ctx, { entity: 'class', id: row.id, action: 'create', summary: `Added ${describe(row)}`, after: row });
    return { class: row, warnings: await findOverlaps(q, row) };
  });
}

export function updateClass(db: DB, id: number, input: ClassUpdate, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const before = await one<ClassRow>(q, 'SELECT * FROM classes WHERE id = $1 FOR UPDATE', [id]);
    if (!before) throw notFound('Class not found');
    if (input.version !== undefined && input.version !== before.version) {
      throw conflict('This class was changed by someone else. Reload and try again.');
    }
    const { version: _v, scope, ...fields } = input;
    const row = await writeClass(q, id, { ...fields, activity_description: fields.activity_type ? fields.activity_description : null }, ctx);
    await audit(q, ctx, { entity: 'class', id, action: 'update', summary: `Edited ${describe(row)}`, before, after: row });

    let seriesUpdated = 0;
    if (scope === 'future' && before.series_id) {
      const shared: Partial<ClassRow> = {
        course_name: fields.course_name,
        course_code: fields.course_code,
        faculty: fields.faculty,
        venue: fields.venue,
        class_type: fields.class_type,
        start_time: fields.start_time,
        end_time: fields.end_time,
        notes: fields.notes,
      };
      const siblings = await q.query<ClassRow>(
        `SELECT * FROM classes WHERE series_id = $1 AND date > $2 AND id <> $3 AND status <> 'cancelled' ORDER BY date`,
        [before.series_id, before.date, id],
      );
      for (const s of siblings) {
        const updated = await writeClass(q, s.id, shared, ctx);
        await audit(q, ctx, { entity: 'class', id: s.id, action: 'update', summary: `Edited ${describe(updated)} (series update)`, before: s, after: updated });
        seriesUpdated++;
      }
    }
    return { class: row, warnings: await findOverlaps(q, row), series_updated: seriesUpdated };
  });
}

export function rescheduleClass(db: DB, id: number, input: z.infer<typeof rescheduleSchema>, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const before = await getClass(q, id);
    const sameSlot = input.date === before.date && input.start_time === before.start_time && input.end_time === before.end_time;
    if (sameSlot && (!input.venue || input.venue === before.venue)) throw badRequest('The new slot is identical to the current one');
    const originalDate = before.original_date ?? before.date;
    const originalStart = before.original_start_time ?? before.start_time;
    const back = input.date === originalDate && input.start_time === originalStart;
    const row = await writeClass(
      q,
      id,
      {
        date: input.date,
        start_time: input.start_time,
        end_time: input.end_time,
        venue: input.venue ?? before.venue,
        status: back ? 'scheduled' : 'rescheduled',
        status_reason: back ? null : input.reason,
        original_date: back ? null : originalDate,
        original_start_time: back ? null : originalStart,
      },
      ctx,
    );
    await audit(q, ctx, {
      entity: 'class',
      id,
      action: 'reschedule',
      summary: `Rescheduled ${before.course_code} from ${before.date} ${before.start_time} to ${row.date} ${row.start_time}`,
      before,
      after: row,
    });
    return { class: row, warnings: await findOverlaps(q, row) };
  });
}

export function cancelClass(db: DB, id: number, reason: string | null, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const before = await getClass(q, id);
    if (before.status === 'cancelled') throw badRequest('Class is already cancelled');
    const row = await writeClass(q, id, { status: 'cancelled', status_reason: reason }, ctx);
    await audit(q, ctx, { entity: 'class', id, action: 'cancel', summary: `Cancelled ${describe(row)}`, before, after: row });
    return { class: row };
  });
}

export function restoreClass(db: DB, id: number, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const before = await getClass(q, id);
    if (before.status !== 'cancelled') throw badRequest('Class is not cancelled');
    const row = await writeClass(q, id, { status: before.original_date ? 'rescheduled' : 'scheduled', status_reason: null }, ctx);
    await audit(q, ctx, { entity: 'class', id, action: 'restore', summary: `Restored ${describe(row)}`, before, after: row });
    return { class: row, warnings: await findOverlaps(q, row) };
  });
}

export function deleteClass(db: DB, id: number, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const before = await getClass(q, id);
    const linked = await one(q, 'SELECT * FROM important_dates WHERE class_id = $1', [id]);
    await q.query('DELETE FROM classes WHERE id = $1', [id]); // cascades to important_dates
    if (linked) {
      await audit(q, ctx, { entity: 'important_date', id: linked.id as number, action: 'auto_delete', summary: `Removed "${linked.title}" (class deleted)`, before: linked });
    }
    await audit(q, ctx, { entity: 'class', id, action: 'delete', summary: `Removed ${describe(before)}`, before });
  });
}

export const MAX_SERIES_OCCURRENCES = 300;

export function createSeries(db: DB, input: SeriesInput, ctx: AuditCtx) {
  const skip = new Set(input.skip_dates);
  const days = new Set(input.days_of_week);
  const dates: string[] = [];
  for (let d = input.start_date; d <= input.end_date; d = addDays(d, 1)) if (days.has(dayOfWeek(d)) && !skip.has(d)) dates.push(d);
  if (dates.length === 0) throw badRequest('No dates in that range match the selected weekdays');
  if (dates.length > MAX_SERIES_OCCURRENCES) throw badRequest(`A series can have at most ${MAX_SERIES_OCCURRENCES} classes`);

  return db.tx(async (q) => {
    const series = (await one<{ id: number }>(
      q,
      `INSERT INTO class_series (course_name, course_code, days_of_week, start_date, end_date, created_by)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6) RETURNING id`,
      [input.course_name, input.course_code, JSON.stringify([...days].sort()), input.start_date, input.end_date, ctx.actor?.id ?? null],
    ))!;
    const { start_date: _s, end_date: _e, days_of_week: _d, skip_dates: _k, ...fields } = input;
    for (const date of dates) await insertClass(q, { ...fields, date }, ctx, series.id);
    await audit(q, ctx, {
      entity: 'class_series',
      id: series.id,
      action: 'create',
      summary: `Added recurring ${input.course_code} ${input.course_name}: ${dates.length} classes ${input.start_date} → ${input.end_date}`,
      after: { ...input, occurrences: dates.length },
    });
    return { series_id: series.id, created: dates.length };
  });
}

export function deleteSeries(db: DB, seriesId: number, from: string, ctx: AuditCtx) {
  return db.tx(async (q) => {
    const series = await one<{ course_code: string; end_date: string }>(q, 'SELECT * FROM class_series WHERE id = $1', [seriesId]);
    if (!series) throw notFound('Recurring series not found');
    const linked = (await one<{ n: number }>(
      q,
      `SELECT count(*)::int AS n FROM important_dates d JOIN classes c ON c.id = d.class_id WHERE c.series_id = $1 AND c.date >= $2`,
      [seriesId, from],
    ))!.n;
    const removed = (await q.query('DELETE FROM classes WHERE series_id = $1 AND date >= $2 RETURNING id', [seriesId, from])).length;
    const remaining = (await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM classes WHERE series_id = $1', [seriesId]))!.n;
    if (remaining === 0) await q.query('DELETE FROM class_series WHERE id = $1', [seriesId]);
    // Only ever shorten the series: a cut-off after its end must not extend it.
    else if (removed > 0 && addDays(from, -1) < series.end_date) {
      await q.query('UPDATE class_series SET end_date = $1 WHERE id = $2', [addDays(from, -1), seriesId]);
    }
    await audit(q, ctx, {
      entity: 'class_series',
      id: seriesId,
      action: 'delete',
      summary: `Removed ${removed} recurring ${series.course_code} classes from ${from}${linked ? ` (and ${linked} linked important dates)` : ''}`,
      before: series,
    });
    return { removed, remaining, important_dates_removed: linked };
  });
}
