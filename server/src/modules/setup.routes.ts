import { Router } from 'express';
import { z, type ZodType } from 'zod';
import { one, type DB } from '../db/index.js';
import { requireRole } from '../auth/auth.js';
import { audit, ctxFrom, type AuditEntity } from '../lib/audit.js';
import { conflict, notFound } from '../lib/errors.js';
import { ah, idParam } from '../lib/http.js';
import { notify } from '../lib/notify.js';
import { zOptText, zText, zTime } from '../lib/validation.js';

/**
 * Timetable master data: course catalogue, classrooms and standard session
 * slots. Classes copy these values when scheduled, so later catalogue edits
 * never rewrite past timetable history.
 */

const courseSchema = z.object({
  course_code: zText(40).transform((s) => s.toUpperCase().replace(/\s+/g, '')),
  course_name: zText(200),
  default_faculty: zOptText(200),
  active: z.boolean().default(true),
});

const classroomSchema = z.object({
  room: zText(60),
  building: zOptText(120),
  capacity: z.coerce.number().int().positive().max(5000).nullish().transform((v) => v ?? null),
  active: z.boolean().default(true),
});

const sessionSchema = z
  .object({ label: zText(60), start_time: zTime, end_time: zTime })
  .refine((v) => v.end_time > v.start_time, { message: 'End time must be after start time', path: ['end_time'] });

interface Resource {
  path: string;
  table: string;
  entity: AuditEntity;
  schema: ZodType<Record<string, unknown>>;
  cols: string[];
  order: string;
  label: (r: Record<string, unknown>) => string;
  duplicate: string;
}

const RESOURCES: Resource[] = [
  {
    path: 'courses',
    table: 'courses',
    entity: 'course',
    schema: courseSchema,
    cols: ['course_code', 'course_name', 'default_faculty', 'active'],
    order: 'active DESC, course_code',
    label: (r) => `${r.course_code} ${r.course_name}`,
    duplicate: 'A course with that code already exists',
  },
  {
    path: 'classrooms',
    table: 'classrooms',
    entity: 'classroom',
    schema: classroomSchema,
    cols: ['room', 'building', 'capacity', 'active'],
    order: 'active DESC, room',
    label: (r) => `room ${r.room}`,
    duplicate: 'That classroom already exists',
  },
  {
    path: 'sessions',
    table: 'session_slots',
    entity: 'session_slot',
    schema: sessionSchema,
    cols: ['label', 'start_time', 'end_time'],
    order: 'start_time, label',
    label: (r) => `${r.label} (${r.start_time}–${r.end_time})`,
    duplicate: 'A session with that name already exists',
  },
];

const isUnique = (e: unknown) => (e as { code?: string })?.code === '23505';

export function setupRouter(db: DB) {
  const r = Router();
  const academicAdmin = requireRole('super_admin', 'academic_admin');

  /** Everything the class form needs, in one request. */
  r.get(
    '/',
    ah(async (_req, res) => {
      const [courses, classrooms, sessions] = await Promise.all(RESOURCES.map((x) => db.query(`SELECT * FROM ${x.table} ORDER BY ${x.order}`)));
      res.json({ courses, classrooms, sessions });
    }),
  );

  for (const x of RESOURCES) {
    const insertSql = `INSERT INTO ${x.table} (${x.cols.join(', ')}) VALUES (${x.cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`;

    r.get(
      `/${x.path}`,
      ah(async (_req, res) => {
        res.json({ items: await db.query(`SELECT * FROM ${x.table} ORDER BY ${x.order}`) });
      }),
    );

    r.post(
      `/${x.path}`,
      academicAdmin,
      ah(async (req, res) => {
        const data = x.schema.parse(req.body);
        const ctx = ctxFrom(req);
        try {
          const row = await db.tx(async (q) => {
            const created = (await one(q, insertSql, x.cols.map((c) => data[c])))!;
            await audit(q, ctx, { entity: x.entity, id: created.id as number, action: 'create', summary: `Added ${x.label(created)}`, after: created });
            return created;
          });
          await notify('setup');
          res.status(201).json({ item: row });
        } catch (e) {
          if (isUnique(e)) throw conflict(x.duplicate);
          throw e;
        }
      }),
    );

    /** Bulk add (paste from a spreadsheet). Existing entries are skipped, not overwritten. */
    r.post(
      `/${x.path}/bulk`,
      academicAdmin,
      ah(async (req, res) => {
        const { items } = z.object({ items: z.array(z.unknown()).min(1).max(500) }).parse(req.body);
        const rows = items.map((it, i) => {
          const parsed = x.schema.safeParse(it);
          if (!parsed.success) throw conflict(`Row ${i + 1}: ${parsed.error.issues[0].path.join('.') || 'value'} ${parsed.error.issues[0].message}`);
          return parsed.data;
        });
        const ctx = ctxFrom(req);
        const result = await db.tx(async (q) => {
          let created = 0;
          const skipped: string[] = [];
          for (const data of rows) {
            const row = await one(q, `${insertSql.replace(' RETURNING *', '')} ON CONFLICT DO NOTHING RETURNING *`, x.cols.map((c) => data[c]));
            if (row) created++;
            else skipped.push(x.label(data));
          }
          await audit(q, ctx, { entity: x.entity, id: null, action: 'bulk_create', summary: `Imported ${created} ${x.path} (${skipped.length} already existed)` });
          return { created, skipped };
        });
        await notify('setup');
        res.status(201).json(result);
      }),
    );

    r.put(
      `/${x.path}/:id`,
      academicAdmin,
      ah(async (req, res) => {
        const id = idParam(req);
        const data = x.schema.parse(req.body);
        const ctx = ctxFrom(req);
        try {
          const row = await db.tx(async (q) => {
            const before = await one(q, `SELECT * FROM ${x.table} WHERE id = $1`, [id]);
            if (!before) throw notFound();
            const after = (await one(
              q,
              `UPDATE ${x.table} SET ${x.cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = now() WHERE id = $${x.cols.length + 1} RETURNING *`,
              [...x.cols.map((c) => data[c]), id],
            ))!;
            await audit(q, ctx, { entity: x.entity, id, action: 'update', summary: `Edited ${x.label(after)}`, before, after });
            return after;
          });
          await notify('setup');
          res.json({ item: row });
        } catch (e) {
          if (isUnique(e)) throw conflict(x.duplicate);
          throw e;
        }
      }),
    );

    r.delete(
      `/${x.path}/:id`,
      academicAdmin,
      ah(async (req, res) => {
        const id = idParam(req);
        const ctx = ctxFrom(req);
        await db.tx(async (q) => {
          const before = await one(q, `DELETE FROM ${x.table} WHERE id = $1 RETURNING *`, [id]);
          if (!before) throw notFound();
          await audit(q, ctx, { entity: x.entity, id, action: 'delete', summary: `Removed ${x.label(before)}`, before });
        });
        await notify('setup');
        res.status(204).end();
      }),
    );
  }

  return r;
}
