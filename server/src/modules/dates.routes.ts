import { Router } from 'express';
import { z } from 'zod';
import { one, type DB, type Queryable } from '../db/index.js';
import { requireRole } from '../auth/auth.js';
import { audit, ctxFrom } from '../lib/audit.js';
import { conflict, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { ah, csvParam, idParam, likeTerm, rangeQuery } from '../lib/http.js';
import { addDays, todayIST } from '../lib/time.js';
import { zDate, zOptText, zText, zTime } from '../lib/validation.js';
import { DATE_CATEGORIES } from '../shared/constants.js';

const academicAdmin = requireRole('super_admin', 'academic_admin');

const dateInput = z
  .object({
    title: zText(200),
    category: z.enum(DATE_CATEGORIES),
    date: zDate,
    end_date: zDate.nullish().transform((v) => v ?? null),
    start_time: zTime.nullish().transform((v) => v ?? null),
    end_time: zTime.nullish().transform((v) => v ?? null),
    course_code: zOptText(40).transform((v) => (v ? v.toUpperCase() : null)),
    course_name: zOptText(200),
    description: zOptText(4000),
    status: z.enum(['active', 'cancelled']).default('active'),
  })
  .refine((v) => !v.end_date || v.end_date >= v.date, { message: 'End date must be on or after the start date', path: ['end_date'] })
  .refine((v) => !v.end_time || v.start_time, { message: 'Set a start time before an end time', path: ['start_time'] })
  .refine((v) => !v.end_time || !v.start_time || v.end_date || v.end_time > v.start_time, {
    message: 'End time must be after start time',
    path: ['end_time'],
  });

const COLS = ['title', 'category', 'date', 'end_date', 'start_time', 'end_time', 'course_code', 'course_name', 'description', 'status'] as const;

interface DateRow {
  id: number;
  class_id: number | null;
  title: string;
  date: string;
  [k: string]: unknown;
}

export function datesRouter(db: DB) {
  const r = Router();

  const get = async (q: Queryable, id: number) => {
    const row = await one<DateRow>(q, 'SELECT * FROM important_dates WHERE id = $1', [id]);
    if (!row) throw notFound('Important date not found');
    return row;
  };
  const assertStandalone = (row: DateRow) => {
    if (row.class_id) throw conflict('This date is generated from a class activity. Edit or cancel the class in the timetable instead.');
  };

  r.get(
    '/',
    ah(async (req, res) => {
      const today = todayIST();
      const { from, to } = rangeQuery(req, { from: today, to: addDays(today, 180) }, 800);
      const categories = csvParam(req.query.category).filter((c) => (DATE_CATEGORIES as readonly string[]).includes(c));
      const f = z
        .object({
          course: z.string().trim().toUpperCase().optional(),
          q: z.string().trim().max(100).optional(),
          include_cancelled: z.enum(['0', '1']).default('1'),
          source: z.enum(['class', 'manual']).optional(),
        })
        .parse(req.query);

      const params: unknown[] = [to, from];
      const where = ['d.date <= $1', 'coalesce(d.end_date, d.date) >= $2'];
      const add = (clause: (n: string) => string, value: unknown) => {
        params.push(value);
        where.push(clause(`$${params.length}`));
      };
      if (categories.length) add((n) => `d.category = ANY(${n}::text[])`, categories);
      if (f.course) add((n) => `d.course_code = ${n}`, f.course);
      if (f.q) add((n) => `(d.title ILIKE ${n} OR d.description ILIKE ${n} OR d.course_name ILIKE ${n})`, likeTerm(f.q));
      if (f.include_cancelled === '0') where.push("d.status = 'active'");
      if (f.source === 'class') where.push('d.class_id IS NOT NULL');
      if (f.source === 'manual') where.push('d.class_id IS NULL');

      const rows = await db.query(
        `SELECT d.*, c.status AS class_status, c.venue AS class_venue, c.faculty AS class_faculty
         FROM important_dates d LEFT JOIN classes c ON c.id = d.class_id
         WHERE ${where.join(' AND ')}
         ORDER BY d.date, coalesce(d.start_time, '00:00'), d.title`,
        params,
      );
      res.json({ from, to, dates: rows });
    }),
  );

  r.get(
    '/:id',
    ah(async (req, res) => {
      const row = await one(
        db,
        `SELECT d.*, c.status AS class_status, c.venue AS class_venue FROM important_dates d
         LEFT JOIN classes c ON c.id = d.class_id WHERE d.id = $1`,
        [idParam(req)],
      );
      if (!row) throw notFound('Important date not found');
      res.json({ date: row });
    }),
  );

  r.post(
    '/',
    academicAdmin,
    ah(async (req, res) => {
      const input = dateInput.parse(req.body);
      const ctx = ctxFrom(req);
      const row = await db.tx(async (q) => {
        const created = (await one<DateRow>(
          q,
          `INSERT INTO important_dates (${COLS.join(', ')}, created_by, updated_by)
           VALUES (${COLS.map((_, i) => `$${i + 1}`).join(', ')}, $${COLS.length + 1}, $${COLS.length + 1}) RETURNING *`,
          [...COLS.map((c) => input[c]), ctx.actor!.id],
        ))!;
        await audit(q, ctx, { entity: 'important_date', id: created.id, action: 'create', summary: `Added "${created.title}" on ${created.date}`, after: created });
        return created;
      });
      await notify('dates');
      res.status(201).json({ date: row });
    }),
  );

  r.put(
    '/:id',
    academicAdmin,
    ah(async (req, res) => {
      const id = idParam(req);
      const input = dateInput.parse(req.body);
      const ctx = ctxFrom(req);
      const row = await db.tx(async (q) => {
        const before = await get(q, id);
        assertStandalone(before);
        const after = (await one<DateRow>(
          q,
          `UPDATE important_dates SET ${COLS.map((c, i) => `${c} = $${i + 1}`).join(', ')},
             updated_by = $${COLS.length + 1}, updated_at = now() WHERE id = $${COLS.length + 2} RETURNING *`,
          [...COLS.map((c) => input[c]), ctx.actor!.id, id],
        ))!;
        await audit(q, ctx, { entity: 'important_date', id, action: 'update', summary: `Edited "${after.title}" on ${after.date}`, before, after });
        return after;
      });
      await notify('dates');
      res.json({ date: row });
    }),
  );

  r.delete(
    '/:id',
    academicAdmin,
    ah(async (req, res) => {
      const id = idParam(req);
      const ctx = ctxFrom(req);
      await db.tx(async (q) => {
        const before = await get(q, id);
        assertStandalone(before);
        await q.query('DELETE FROM important_dates WHERE id = $1', [id]);
        await audit(q, ctx, { entity: 'important_date', id, action: 'delete', summary: `Removed "${before.title}" (${before.date})`, before });
      });
      await notify('dates');
      res.status(204).end();
    }),
  );

  return r;
}
