import { Router } from 'express';
import { z } from 'zod';
import type { DB } from '../db/index.js';
import { requireRole, type AuthUser } from '../auth/auth.js';
import type { AuditEntity } from '../lib/audit.js';
import { ah } from '../lib/http.js';

const SCOPE: Record<AuthUser['role'], AuditEntity[]> = {
  super_admin: ['class', 'class_series', 'important_date', 'placement_event', 'announcement', 'user', 'auth', 'course', 'classroom', 'session_slot'],
  academic_admin: ['class', 'class_series', 'important_date', 'announcement', 'course', 'classroom', 'session_slot'],
  placement_admin: ['placement_event', 'announcement'],
  committee_member: [],
};

export function auditRouter(db: DB) {
  const r = Router();
  r.use(requireRole('super_admin', 'academic_admin', 'placement_admin'));

  r.get(
    '/',
    ah(async (req, res) => {
      const q = z
        .object({
          entity: z.string().optional(),
          entity_id: z.coerce.number().int().positive().optional(),
          action: z.string().max(40).optional(),
          actor: z.coerce.number().int().positive().optional(),
          before_id: z.coerce.number().int().positive().optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
        })
        .parse(req.query);
      const allowed = SCOPE[req.user!.role];
      const entities = q.entity ? allowed.filter((e) => e === q.entity) : allowed;
      if (entities.length === 0) return res.json({ entries: [], has_more: false });
      const rows = await db.query<{ id: string | number }>(
        `SELECT id, entity_type, entity_id, action, summary, actor_id, actor_name, actor_email, ip, user_agent,
                before_json AS before, after_json AS after, created_at
         FROM audit_log
         WHERE entity_type = ANY($1::text[])
           AND ($2::int IS NULL OR entity_id = $2)
           AND ($3::text IS NULL OR action = $3)
           AND ($4::int IS NULL OR actor_id = $4)
           AND ($5::bigint IS NULL OR id < $5)
         ORDER BY id DESC LIMIT $6`,
        [entities, q.entity_id ?? null, q.action ?? null, q.actor ?? null, q.before_id ?? null, q.limit + 1],
      );
      const entries = rows.slice(0, q.limit).map((e) => ({ ...e, id: Number(e.id) }));
      res.json({ entries, has_more: rows.length > q.limit, next_before_id: entries.at(-1)?.id ?? null });
    }),
  );

  /**
   * Database-level change log written by triggers: includes edits made
   * outside the portal (e.g. in the Supabase Table Editor).
   */
  r.get(
    '/changes',
    ah(async (req, res) => {
      const q = z
        .object({
          table: z.string().max(40).optional(),
          row_id: z.coerce.number().int().positive().optional(),
          before_id: z.coerce.number().int().positive().optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
        })
        .parse(req.query);
      const allowed = TABLE_SCOPE[req.user!.role];
      const tables = q.table ? allowed.filter((t) => t === q.table) : allowed;
      if (tables.length === 0) return res.json({ entries: [], has_more: false });
      const rows = await db.query<{ id: string | number }>(
        `SELECT id, table_name, row_id, operation, changed_fields, actor_id, actor, db_role, old_data, new_data, changed_at
         FROM change_log
         WHERE table_name = ANY($1::text[]) AND ($2::int IS NULL OR row_id = $2) AND ($3::bigint IS NULL OR id < $3)
         ORDER BY id DESC LIMIT $4`,
        [tables, q.row_id ?? null, q.before_id ?? null, q.limit + 1],
      );
      const entries = rows.slice(0, q.limit).map((e) => ({ ...e, id: Number(e.id) }));
      res.json({ entries, has_more: rows.length > q.limit, next_before_id: entries.at(-1)?.id ?? null });
    }),
  );

  return r;
}

const TABLE_SCOPE: Record<AuthUser['role'], string[]> = {
  super_admin: ['users', 'classes', 'class_series', 'important_dates', 'placement_events', 'announcements', 'courses', 'classrooms', 'session_slots'],
  academic_admin: ['classes', 'class_series', 'important_dates', 'announcements', 'courses', 'classrooms', 'session_slots'],
  placement_admin: ['placement_events', 'announcements'],
  committee_member: [],
};
