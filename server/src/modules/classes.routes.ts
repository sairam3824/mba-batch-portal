import { Router } from 'express';
import { z } from 'zod';
import { one, type DB } from '../db/index.js';
import { requireRole } from '../auth/auth.js';
import { ctxFrom } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { ah, idParam, rangeQuery } from '../lib/http.js';
import { addDays, todayIST } from '../lib/time.js';
import { zDate, zOptText } from '../lib/validation.js';
import {
  cancelClass,
  classInputSchema,
  classUpdateSchema,
  createClass,
  createSeries,
  deleteClass,
  deleteSeries,
  getClass,
  rescheduleClass,
  rescheduleSchema,
  restoreClass,
  seriesInputSchema,
  updateClass,
} from './classes.service.js';

const academicAdmin = requireRole('super_admin', 'academic_admin');

export function classesRouter(db: DB) {
  const r = Router();

  // ---- Public reads ----
  r.get(
    '/',
    ah(async (req, res) => {
      const today = todayIST();
      const { from, to } = rangeQuery(req, { from: today, to: addDays(today, 6) }, 200);
      const q = z
        .object({
          course: z.string().trim().toUpperCase().optional(),
          include_cancelled: z.enum(['0', '1']).default('1'),
          activities_only: z.enum(['0', '1']).default('0'),
        })
        .parse(req.query);
      const rows = await db.query(
        `SELECT c.*, d.id AS important_date_id
         FROM classes c LEFT JOIN important_dates d ON d.class_id = c.id
         WHERE c.date BETWEEN $1 AND $2
           AND ($3::text IS NULL OR c.course_code = $3)
           AND ($4 OR c.status <> 'cancelled')
           AND (NOT $5 OR c.activity_type IS NOT NULL)
         ORDER BY c.date, c.start_time, c.course_code`,
        [from, to, q.course || null, q.include_cancelled === '1', q.activities_only === '1'],
      );
      res.json({ from, to, classes: rows });
    }),
  );

  r.get(
    '/courses',
    ah(async (_req, res) => {
      const rows = await db.query(
        `SELECT course_code, max(course_name) AS course_name FROM (
           SELECT course_code, course_name FROM courses
           UNION ALL SELECT course_code, course_name FROM classes
           UNION ALL SELECT course_code, course_name FROM important_dates WHERE course_code IS NOT NULL
         ) t GROUP BY course_code ORDER BY course_code`,
      );
      res.json({ courses: rows });
    }),
  );

  r.get(
    '/:id',
    ah(async (req, res) => {
      const id = idParam(req);
      const cls = await getClass(db, id);
      const linked = (await one<{ id: number }>(db, 'SELECT id, title, date, status FROM important_dates WHERE class_id = $1', [id])) ?? null;
      const series = cls.series_id ? ((await one(db, 'SELECT * FROM class_series WHERE id = $1', [cls.series_id])) ?? null) : null;
      res.json({ class: { ...cls, important_date_id: linked?.id ?? null }, important_date: linked, series });
    }),
  );

  // ---- Admin writes ----
  const done = async () => notify('classes', 'dates');

  r.post(
    '/',
    academicAdmin,
    ah(async (req, res) => {
      const result = await createClass(db, classInputSchema.parse(req.body), ctxFrom(req));
      await done();
      res.status(201).json(result);
    }),
  );

  r.post(
    '/series',
    academicAdmin,
    ah(async (req, res) => {
      const result = await createSeries(db, seriesInputSchema.parse(req.body), ctxFrom(req));
      await done();
      res.status(201).json(result);
    }),
  );

  r.delete(
    '/series/:id',
    academicAdmin,
    ah(async (req, res) => {
      const { from } = z.object({ from: zDate.optional() }).parse(req.query);
      const result = await deleteSeries(db, idParam(req), from ?? todayIST(), ctxFrom(req));
      await done();
      res.json(result);
    }),
  );

  r.put(
    '/:id',
    academicAdmin,
    ah(async (req, res) => {
      const result = await updateClass(db, idParam(req), classUpdateSchema.parse(req.body), ctxFrom(req));
      await done();
      res.json(result);
    }),
  );

  r.post(
    '/:id/reschedule',
    academicAdmin,
    ah(async (req, res) => {
      const result = await rescheduleClass(db, idParam(req), rescheduleSchema.parse(req.body), ctxFrom(req));
      await done();
      res.json(result);
    }),
  );

  r.post(
    '/:id/cancel',
    academicAdmin,
    ah(async (req, res) => {
      const { reason } = z.object({ reason: zOptText(500) }).parse(req.body ?? {});
      const result = await cancelClass(db, idParam(req), reason, ctxFrom(req));
      await done();
      res.json(result);
    }),
  );

  r.post(
    '/:id/restore',
    academicAdmin,
    ah(async (req, res) => {
      const result = await restoreClass(db, idParam(req), ctxFrom(req));
      await done();
      res.json(result);
    }),
  );

  r.delete(
    '/:id',
    academicAdmin,
    ah(async (req, res) => {
      await deleteClass(db, idParam(req), ctxFrom(req));
      await done();
      res.status(204).end();
    }),
  );

  return r;
}
