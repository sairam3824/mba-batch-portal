import { Router } from 'express';
import { z } from 'zod';
import { one, type DB, type Queryable } from '../db/index.js';
import { currentUser, hashPassword, requireRole } from '../auth/auth.js';
import { audit, ctxFrom } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import { ah, idParam, likeTerm } from '../lib/http.js';
import { zText } from '../lib/validation.js';
import { config } from '../config.js';
import { ROLES } from '../shared/constants.js';
import { passwordSchema } from './auth.routes.js';
import { accountInput, assertCapacity, createAccount, optUsername, PUBLIC_COLS } from './accounts.service.js';

const updateInput = z.object({ name: zText(120), username: optUsername, role: z.enum(ROLES), active: z.boolean() });

interface UserRow {
  id: number;
  email: string;
  name: string;
  role: string;
  active: boolean;
}

export function usersRouter(db: DB) {
  const r = Router();
  r.use(requireRole('super_admin'));

  const get = async (q: Queryable, id: number) => {
    const row = await one<UserRow>(q, `SELECT ${PUBLIC_COLS} FROM users WHERE id = $1`, [id]);
    if (!row) throw notFound('User not found');
    return row;
  };

  r.get(
    '/',
    ah(async (req, res) => {
      const q = z.object({ q: z.string().trim().max(100).optional(), role: z.enum(ROLES).optional() }).parse(req.query);
      const rows = await db.query(
        `SELECT ${PUBLIC_COLS} FROM users
         WHERE ($1::text IS NULL OR role = $1) AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2 OR username ILIKE $2)
         ORDER BY CASE role WHEN 'super_admin' THEN 0 WHEN 'academic_admin' THEN 1 WHEN 'placement_admin' THEN 2 ELSE 3 END, name`,
        [q.role ?? null, q.q ? likeTerm(q.q) : null],
      );
      const { n } = (await one<{ n: number }>(db, 'SELECT count(*)::int AS n FROM users WHERE active'))!;
      res.json({ users: rows, active_count: n, max_accounts: config.maxAccounts });
    }),
  );

  r.post(
    '/',
    ah(async (req, res) => {
      const data = accountInput.parse(req.body);
      const ctx = ctxFrom(req);
      const user = await db.tx((q) => createAccount(q, data, ctx));
      await notify('users');
      res.status(201).json({ user });
    }),
  );

  r.put(
    '/:id',
    ah(async (req, res) => {
      const id = idParam(req);
      const data = updateInput.parse(req.body);
      const ctx = ctxFrom(req);
      const user = await db.tx(async (q) => {
        if (data.username && (await one(q, 'SELECT 1 FROM users WHERE username = $1 AND id <> $2', [data.username, id]))) {
          throw conflict('That username is taken');
        }
        // Serialise super-admin changes so two concurrent demotions can't remove the last one.
        await q.query("SELECT id FROM users WHERE role = 'super_admin' FOR UPDATE");
        const before = await get(q, id);
        if (data.active && !before.active) await assertCapacity(q);
        const losingSuper = before.role === 'super_admin' && before.active && (data.role !== 'super_admin' || !data.active);
        if (losingSuper) {
          const { n } = (await one<{ n: number }>(q, "SELECT count(*)::int AS n FROM users WHERE role = 'super_admin' AND active"))!;
          if (n <= 1) throw badRequest('At least one active super admin is required');
        }
        const after = (await one<UserRow>(
          q,
          `UPDATE users SET name = $1, role = $2, active = $3, username = $6,
             token_version = token_version + $4, updated_at = now() WHERE id = $5 RETURNING ${PUBLIC_COLS}`,
          // Deactivation revokes live sessions immediately.
          [data.name, data.role, data.active, !data.active && before.active ? 1 : 0, id, data.username],
        ))!;
        const changed = before.role !== after.role || before.active !== after.active;
        await audit(q, ctx, {
          entity: 'user',
          id,
          action: changed ? 'permissions' : 'update',
          summary: `Updated ${after.email}: ${after.role}${after.active ? '' : ' (deactivated)'}`,
          before,
          after,
        });
        return after;
      });
      await notify('users');
      res.json({ user });
    }),
  );

  r.post(
    '/:id/reset-password',
    ah(async (req, res) => {
      const id = idParam(req);
      const { password } = z.object({ password: passwordSchema }).parse(req.body);
      const ctx = ctxFrom(req);
      const target = await get(db, id);
      const hash = await hashPassword(password);
      await db.tx(async (q) => {
        await q.query(
          `UPDATE users SET password_hash = $1, must_change_password = true, token_version = token_version + 1, updated_at = now() WHERE id = $2`,
          [hash, id],
        );
        await audit(q, ctx, { entity: 'user', id, action: 'reset_password', summary: `Reset password for ${target.email}` });
      });
      res.status(204).end();
    }),
  );

  r.delete(
    '/:id',
    ah(async (req, res) => {
      const id = idParam(req);
      if (id === currentUser(req).id) throw badRequest('You cannot delete your own account');
      const ctx = ctxFrom(req);
      await db.tx(async (q) => {
        const before = await get(q, id);
        if (before.role === 'super_admin') {
          const { n } = (await one<{ n: number }>(q, "SELECT count(*)::int AS n FROM users WHERE role = 'super_admin' AND active"))!;
          if (n <= 1 && before.active) throw badRequest('At least one active super admin is required');
        }
        await q.query('DELETE FROM users WHERE id = $1', [id]);
        await audit(q, ctx, { entity: 'user', id, action: 'delete', summary: `Deleted account ${before.email}`, before });
      });
      await notify('users');
      res.status(204).end();
    }),
  );

  return r;
}
