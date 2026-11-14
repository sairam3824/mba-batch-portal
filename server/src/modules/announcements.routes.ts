import { Router } from 'express';
import { z } from 'zod';
import { one, type DB, type Queryable } from '../db/index.js';
import { can, requireRole } from '../auth/auth.js';
import { audit, ctxFrom } from '../lib/audit.js';
import { forbidden, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { ah, idParam } from '../lib/http.js';
import { zText } from '../lib/validation.js';
import { ANNOUNCEMENT_CATEGORIES, VISIBILITIES, type AnnouncementCategory } from '../shared/constants.js';

const anyAdmin = requireRole('super_admin', 'academic_admin', 'placement_admin');

const input = z
  .object({
    title: zText(200),
    body: zText(10000),
    category: z.enum(ANNOUNCEMENT_CATEGORIES),
    audience: z.enum(VISIBILITIES).default('batch'),
    pinned: z.boolean().default(false),
  })
  .refine((v) => v.audience === 'batch' || v.category === 'placement', {
    message: 'Only placement announcements can be restricted to the committee',
    path: ['audience'],
  });

interface Row {
  id: number;
  title: string;
  category: AnnouncementCategory;
  [k: string]: unknown;
}

export function announcementsRouter(db: DB) {
  const r = Router();

  const get = async (q: Queryable, id: number) => {
    const row = await one<Row>(q, 'SELECT * FROM announcements WHERE id = $1', [id]);
    if (!row) throw notFound('Announcement not found');
    return row;
  };

  r.get(
    '/',
    ah(async (req, res) => {
      const q = z
        .object({
          category: z.enum(ANNOUNCEMENT_CATEGORIES).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(30),
          offset: z.coerce.number().int().min(0).default(0),
        })
        .parse(req.query);
      const rows = await db.query(
        `SELECT a.*, u.name AS author_name FROM announcements a LEFT JOIN users u ON u.id = a.created_by
         WHERE ($1::text IS NULL OR a.category = $1) AND ($2 OR a.audience = 'batch')
         ORDER BY a.pinned DESC, a.created_at DESC LIMIT $3 OFFSET $4`,
        [q.category ?? null, can.viewCommittee(req.user), q.limit + 1, q.offset],
      );
      res.json({ announcements: rows.slice(0, q.limit), has_more: rows.length > q.limit });
    }),
  );

  r.post(
    '/',
    anyAdmin,
    ah(async (req, res) => {
      const data = input.parse(req.body);
      const ctx = ctxFrom(req);
      if (!can.manageAnnouncement(ctx.actor!, data.category)) throw forbidden(`You cannot post ${data.category} announcements`);
      const row = await db.tx(async (q) => {
        const created = (await one<Row>(
          q,
          `INSERT INTO announcements (title, body, category, audience, pinned, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING *`,
          [data.title, data.body, data.category, data.audience, data.pinned, ctx.actor!.id],
        ))!;
        await audit(q, ctx, { entity: 'announcement', id: created.id, action: 'create', summary: `Posted "${created.title}"`, after: created });
        return created;
      });
      await notify('announcements');
      res.status(201).json({ announcement: row });
    }),
  );

  r.put(
    '/:id',
    anyAdmin,
    ah(async (req, res) => {
      const id = idParam(req);
      const data = input.parse(req.body);
      const ctx = ctxFrom(req);
      const row = await db.tx(async (q) => {
        const before = await get(q, id);
        if (!can.manageAnnouncement(ctx.actor!, before.category) || !can.manageAnnouncement(ctx.actor!, data.category)) throw forbidden();
        const after = (await one<Row>(
          q,
          `UPDATE announcements SET title = $1, body = $2, category = $3, audience = $4, pinned = $5, updated_by = $6, updated_at = now()
           WHERE id = $7 RETURNING *`,
          [data.title, data.body, data.category, data.audience, data.pinned, ctx.actor!.id, id],
        ))!;
        await audit(q, ctx, { entity: 'announcement', id, action: 'update', summary: `Edited "${after.title}"`, before, after });
        return after;
      });
      await notify('announcements');
      res.json({ announcement: row });
    }),
  );

  r.delete(
    '/:id',
    anyAdmin,
    ah(async (req, res) => {
      const id = idParam(req);
      const ctx = ctxFrom(req);
      await db.tx(async (q) => {
        const before = await get(q, id);
        if (!can.manageAnnouncement(ctx.actor!, before.category)) throw forbidden();
        await q.query('DELETE FROM announcements WHERE id = $1', [id]);
        await audit(q, ctx, { entity: 'announcement', id, action: 'delete', summary: `Removed "${before.title}"`, before });
      });
      await notify('announcements');
      res.status(204).end();
    }),
  );

  return r;
}
