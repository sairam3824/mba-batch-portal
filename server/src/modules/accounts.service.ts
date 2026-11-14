import { z } from 'zod';
import { hashPassword } from '../auth/auth.js';
import { config } from '../config.js';
import { one, type Queryable } from '../db/index.js';
import { audit, type AuditCtx } from '../lib/audit.js';
import { conflict } from '../lib/errors.js';
import { zText } from '../lib/validation.js';
import { ROLES } from '../shared/constants.js';
import { passwordSchema, usernameSchema } from './auth.routes.js';

export const PUBLIC_COLS = 'id, email, username, name, role, active, must_change_password, last_login_at, created_at, updated_at';

export const optUsername = z
  .union([usernameSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);

export const accountInput = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  username: optUsername,
  name: zText(120),
  role: z.enum(ROLES),
  password: passwordSchema,
});
export type AccountInput = z.infer<typeof accountInput>;

/**
 * Enforces the account cap. The advisory lock serialises concurrent creations
 * so two admins can't both add the last allowed account at the same moment.
 */
export async function assertCapacity(q: Queryable) {
  await q.query("SELECT pg_advisory_xact_lock(hashtext('portal_users_cap'))");
  const { n } = (await one<{ n: number }>(q, 'SELECT count(*)::int AS n FROM users WHERE active'))!;
  if (n >= config.maxAccounts) {
    throw conflict(`The portal allows at most ${config.maxAccounts} active accounts. Deactivate or delete one first.`);
  }
}

/** Creates an account that must change its password at first sign-in. Run inside a transaction. */
export async function createAccount(q: Queryable, data: AccountInput, ctx: AuditCtx) {
  await assertCapacity(q);
  if (await one(q, 'SELECT 1 FROM users WHERE email = $1', [data.email])) throw conflict(`An account with email ${data.email} already exists`);
  if (data.username && (await one(q, 'SELECT 1 FROM users WHERE username = $1', [data.username]))) throw conflict(`The username "${data.username}" is taken`);
  const hash = await hashPassword(data.password);
  const created = (await one<{ id: number; email: string; role: string }>(
    q,
    `INSERT INTO users (email, username, name, role, password_hash, must_change_password) VALUES ($1, $2, $3, $4, $5, true) RETURNING ${PUBLIC_COLS}`,
    [data.email, data.username, data.name, data.role, hash],
  ))!;
  await audit(q, ctx, { entity: 'user', id: created.id, action: 'create', summary: `Added ${created.email} as ${created.role}`, after: created });
  return created;
}
