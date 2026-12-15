import { Router } from 'express';
import { z } from 'zod';
import { one, type DB, type Queryable } from '../db/index.js';
import { can, requireRole, type AuthUser } from '../auth/auth.js';
import { audit, ctxFrom, type AuditCtx } from '../lib/audit.js';
import { badRequest, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { ah, csvParam, idParam, rangeQuery } from '../lib/http.js';
import { addDays, endOfMonth, todayIST } from '../lib/time.js';
import { zDate, zOptText, zText, zTime } from '../lib/validation.js';
import { DATE_PRECISIONS, PLACEMENT_EVENT_TYPES, VISIBILITIES } from '../shared/constants.js';

const placementAdmin = requireRole('super_admin', 'placement_admin');

const timeCheck = {
  fn: (v: { start_time: string | null; end_time: string | null }) => !v.end_time || (!!v.start_time && v.end_time > v.start_time),
  msg: { message: 'End time must be after start time', path: ['end_time'] },
};

const eventInput = z
  .object({
    title: zText(200),
    event_type: z.enum(PLACEMENT_EVENT_TYPES),
    company: zOptText(200),
    /** exact day, or a week / month when the company has only given a window. */
    date_precision: z.enum(DATE_PRECISIONS).default('exact'),
    date: zDate,
    start_time: zTime.nullish().transform((v) => v ?? null),
    end_time: zTime.nullish().transform((v) => v ?? null),
    venue: zOptText(200),
    description: zOptText(4000),
    confidential_notes: zOptText(4000),
    // Secure default: events stay committee-only until explicitly published.
    visibility: z.enum(VISIBILITIES).default('committee'),
  })
  .refine(timeCheck.fn, timeCheck.msg)
  .transform((v) => ({ ...v, ...normaliseWindow(v.date_precision, v.date) }));

/** week: the 7 days starting at `date`; month: the whole calendar month containing `date`. */
export function normaliseWindow(precision: (typeof DATE_PRECISIONS)[number], date: string) {
  if (precision === 'week') return { date, end_date: addDays(date, 6) };
  if (precision === 'month') return { date: `${date.slice(0, 7)}-01`, end_date: endOfMonth(date) };
  return { date, end_date: null as string | null };
}

const rescheduleInput = z
  .object({
    date: zDate,
    start_time: zTime.nullish().transform((v) => v ?? null),
    end_time: zTime.nullish().transform((v) => v ?? null),
    venue: zOptText(200),
    reason: zOptText(500),
  })
  .refine(timeCheck.fn, timeCheck.msg);

const COLS = ['title', 'event_type', 'company', 'date_precision', 'date', 'end_date', 'start_time', 'end_time', 'venue', 'description', 'confidential_notes', 'visibility'] as const;

export interface PlacementRow {
  id: number;
  title: string;
  date: string;
  end_date: string | null;
  date_precision: 'exact' | 'week' | 'month';
  start_time: string | null;
  end_time: string | null;
  venue: string | null;
  visibility: 'batch' | 'committee';
  status: string;
  original_date: string | null;
  original_start_time: string | null;
  confidential_notes: string | null;
  [k: string]: unknown;
}

/** Removes data a viewer may not see. Returns null when the whole event is hidden. */
export function redactPlacement(row: PlacementRow, user: AuthUser | undefined): PlacementRow | null {
  if (can.viewCommittee(user)) return row;
  if (row.visibility !== 'batch') return null;
  return { ...row, confidential_notes: null };
}

export function placementRouter(db: DB) {
  const r = Router();

  const get = async (q: Queryable, id: number) => {
    const row = await one<PlacementRow>(q, 'SELECT * FROM placement_events WHERE id = $1', [id]);
    if (!row) throw notFound('Placement event not found');
    return row;
  };
  const write = async (q: Queryable, id: number, patch: Record<string, unknown>, ctx: AuditCtx) => {
    const cols = Object.keys(patch);
    return (await one<PlacementRow>(
      q,
      `UPDATE placement_events SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_by = $${cols.length + 1},
         updated_at = now() WHERE id = $${cols.length + 2} RETURNING *`,
      [...cols.map((c) => patch[c]), ctx.actor!.id, id],
    ))!;
  };
  /** Runs a mutation in a transaction, audits it and broadcasts the change. */
  const mutate = async (
    req: Parameters<typeof ctxFrom>[0],
    id: number,
    action: string,
    fn: (q: Queryable, before: PlacementRow, ctx: AuditCtx) => Promise<PlacementRow>,
    summary: (before: PlacementRow, after: PlacementRow) => string,
  ) => {
    const ctx = ctxFrom(req);
    const row = await db.tx(async (q) => {
      const before = await get(q, id);
      const after = await fn(q, before, ctx);
      await audit(q, ctx, { entity: 'placement_event', id, action, summary: summary(before, after), before, after });
      return after;
    });
    await notify('placement');
    return row;
  };

  r.get(
    '/',
    ah(async (req, res) => {
      const today = todayIST();
      const { from, to } = rangeQuery(req, { from: today, to: addDays(today, 90) }, 800);
      const types = csvParam(req.query.type).filter((t) => (PLACEMENT_EVENT_TYPES as readonly string[]).includes(t));
      const committee = can.viewCommittee(req.user);
      const params: unknown[] = [from, to];
      // Tentative events (a week or month) appear while their window overlaps the range.
      const where = ['date <= $2', 'coalesce(end_date, date) >= $1'];
      if (!committee || req.query.visibility === 'batch') where.push("visibility = 'batch'");
      else if (req.query.visibility === 'committee') where.push("visibility = 'committee'");
      if (types.length) {
        params.push(types);
        where.push(`event_type = ANY($${params.length}::text[])`);
      }
      const rows = await db.query<PlacementRow>(
        `SELECT * FROM placement_events WHERE ${where.join(' AND ')} ORDER BY date, coalesce(start_time, '00:00'), title`,
        params,
      );
      res.json({ from, to, events: rows.map((row) => redactPlacement(row, req.user)).filter(Boolean) });
    }),
  );

  r.get(
    '/:id',
    ah(async (req, res) => {
      const visible = redactPlacement(await get(db, idParam(req)), req.user);
      if (!visible) throw notFound('Placement event not found');
      res.json({ event: visible });
    }),
  );

  r.post(
    '/',
    placementAdmin,
    ah(async (req, res) => {
      const input = eventInput.parse(req.body);
      const ctx = ctxFrom(req);
      const row = await db.tx(async (q) => {
        const created = (await one<PlacementRow>(
          q,
          `INSERT INTO placement_events (${COLS.join(', ')}, created_by, updated_by)
           VALUES (${COLS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLS.length + 1}, $${COLS.length + 1}) RETURNING *`,
          [...COLS.map((c) => input[c]), ctx.actor!.id],
        ))!;
        await audit(q, ctx, { entity: 'placement_event', id: created.id, action: 'create', summary: `Added "${created.title}" on ${created.date}`, after: created });
        return created;
      });
      await notify('placement');
      res.status(201).json({ event: row });
    }),
  );

  r.put(
    '/:id',
    placementAdmin,
    ah(async (req, res) => {
      const input = eventInput.parse(req.body);
      const row = await mutate(req, idParam(req), 'update', (q, _b, ctx) => write(q, _b.id, input, ctx), (_b, a) => `Edited "${a.title}" on ${a.date}`);
      res.json({ event: row });
    }),
  );

  r.post(
    '/:id/reschedule',
    placementAdmin,
    ah(async (req, res) => {
      const input = rescheduleInput.parse(req.body);
      const row = await mutate(
        req,
        idParam(req),
        'reschedule',
        (q, before, ctx) => {
          if (before.date_precision !== 'exact') {
            throw badRequest('This event has no confirmed date yet. Use Edit to set the confirmed date instead.');
          }
          const same = input.date === before.date && input.start_time === before.start_time && input.end_time === before.end_time;
          if (same && (!input.venue || input.venue === before.venue)) throw badRequest('The new slot is identical to the current one');
          const originalDate = before.original_date ?? before.date;
          const originalStart = before.original_date ? before.original_start_time : before.start_time;
          // Moving the event back to where it was first planned clears the reschedule.
          const back = input.date === originalDate && input.start_time === originalStart;
          return write(
            q,
            before.id,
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
        },
        (b, a) => `Rescheduled "${a.title}" from ${b.date} to ${a.date}`,
      );
      res.json({ event: row });
    }),
  );

  r.post(
    '/:id/cancel',
    placementAdmin,
    ah(async (req, res) => {
      const { reason } = z.object({ reason: zOptText(500) }).parse(req.body ?? {});
      const row = await mutate(
        req,
        idParam(req),
        'cancel',
        (q, before, ctx) => {
          if (before.status === 'cancelled') throw badRequest('Event is already cancelled');
          return write(q, before.id, { status: 'cancelled', status_reason: reason }, ctx);
        },
        (_b, a) => `Cancelled "${a.title}" (${a.date})`,
      );
      res.json({ event: row });
    }),
  );

  r.post(
    '/:id/restore',
    placementAdmin,
    ah(async (req, res) => {
      const row = await mutate(
        req,
        idParam(req),
        'restore',
        (q, before, ctx) => {
          if (before.status !== 'cancelled') throw badRequest('Event is not cancelled');
          return write(q, before.id, { status: before.original_date ? 'rescheduled' : 'scheduled', status_reason: null }, ctx);
        },
        (_b, a) => `Restored "${a.title}" (${a.date})`,
      );
      res.json({ event: row });
    }),
  );

  r.delete(
    '/:id',
    placementAdmin,
    ah(async (req, res) => {
      const id = idParam(req);
      const ctx = ctxFrom(req);
      await db.tx(async (q) => {
        const before = await get(q, id);
        await q.query('DELETE FROM placement_events WHERE id = $1', [id]);
        await audit(q, ctx, { entity: 'placement_event', id, action: 'delete', summary: `Removed "${before.title}" (${before.date})`, before });
      });
      await notify('placement');
      res.status(204).end();
    }),
  );

  return r;
}
