import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { one, type DB } from '../db/index.js';
import { SESSION_COOKIE, cookieOptions, currentUser, hashPassword, signSession, toAuthUser, verifyPassword, type UserRow } from '../auth/auth.js';
import { config } from '../config.js';
import { audit, ctxFrom } from '../lib/audit.js';
import { badRequest, HttpError, unauthorized } from '../lib/errors.js';
import { ah } from '../lib/http.js';

export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), 'Password must contain letters and numbers');

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,40}$/, 'Username: 3–40 characters, letters, numbers, dot, dash or underscore');

export function authRouter(db: DB) {
  const r = Router();
  // A real hash so unknown-account logins take as long as wrong-password ones.
  // Computed lazily: hashing at module load would slow every serverless cold start.
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () => (dummyHash ??= bcrypt.hash('timing-equaliser', config.bcryptRounds));
  const { maxFailures, windowMinutes } = config.loginThrottle;

  r.post(
    '/login',
    ah(async (req, res) => {
      // `login` accepts either the email address or the username.
      const body = z
        .object({
          login: z.string().trim().toLowerCase().min(1).max(200).optional(),
          email: z.string().trim().toLowerCase().min(1).max(200).optional(),
          password: z.string().min(1).max(200),
        })
        .refine((v) => v.login || v.email, { message: 'Enter your email or username', path: ['login'] })
        .parse(req.body);
      const email = (body.login ?? body.email)!;
      const password = body.password;
      const ctx = ctxFrom(req, null);

      // Throttle by account and by IP using the sign-in log itself, so it holds
      // across serverless instances. Failures are logged under the account email.
      const account = await one<{ email: string }>(db, 'SELECT email FROM users WHERE email = $1 OR username = $1 LIMIT 1', [email]);
      const { n } = (await one<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM audit_log
         WHERE entity_type = 'auth' AND action = 'login_failed' AND created_at > now() - make_interval(mins => $3)
           AND (actor_email = $1 OR ip = $2)`,
        [account?.email ?? email, ctx.ip, windowMinutes],
      ))!;
      if (n >= maxFailures) {
        await audit(db, ctx, { entity: 'auth', id: null, action: 'login_blocked', summary: `Sign-in blocked for ${email} (too many attempts)`, email });
        throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${windowMinutes} minutes.`);
      }

      const row = await one<UserRow>(db, 'SELECT * FROM users WHERE email = $1 OR username = $1 LIMIT 1', [email]);
      const ok = await verifyPassword(password, row?.password_hash ?? (await getDummyHash()));
      if (!row || !ok || !row.active) {
        const reason = !row ? 'unknown account' : !ok ? 'wrong password' : 'account deactivated';
        await audit(db, ctx, { entity: 'auth', id: row?.id ?? null, action: 'login_failed', summary: `Failed sign-in for ${email} (${reason})`, email: row?.email ?? email });
        throw unauthorized('Invalid email or password');
      }
      await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
      const user = toAuthUser(row);
      await audit(db, { ...ctx, actor: user }, { entity: 'auth', id: row.id, action: 'login', summary: `${row.email} signed in` });
      res.cookie(SESSION_COOKIE, signSession(row.id, row.token_version), cookieOptions());
      res.json({ user });
    }),
  );

  r.post(
    '/logout',
    ah(async (req, res) => {
      if (req.user) await audit(db, ctxFrom(req), { entity: 'auth', id: req.user.id, action: 'logout', summary: `${req.user.email} signed out` });
      res.clearCookie(SESSION_COOKIE, { ...cookieOptions(), maxAge: undefined });
      res.status(204).end();
    }),
  );

  r.get('/me', (req, res) => {
    res.json({ user: req.user ?? null });
  });

  /** The signed-in admin's own recent sign-in activity. */
  r.get(
    '/activity',
    ah(async (req, res) => {
      const user = currentUser(req);
      const rows = await db.query(
        `SELECT id, action, summary, ip, user_agent, created_at FROM audit_log
         WHERE entity_type = 'auth' AND (entity_id = $1 OR actor_email = $2) ORDER BY id DESC LIMIT 20`,
        [user.id, user.email],
      );
      res.json({ entries: rows });
    }),
  );

  r.post(
    '/change-password',
    ah(async (req, res) => {
      const { current_password, new_password } = z.object({ current_password: z.string().min(1), new_password: passwordSchema }).parse(req.body);
      const user = currentUser(req);
      const row = (await one<UserRow>(db, 'SELECT password_hash FROM users WHERE id = $1', [user.id]))!;
      if (!(await verifyPassword(current_password, row.password_hash!))) throw badRequest('Current password is incorrect');
      if (current_password === new_password) throw badRequest('New password must be different');
      const hash = await hashPassword(new_password);
      const fresh = await db.tx(async (q) => {
        const updated = (await one<UserRow>(
          q,
          `UPDATE users SET password_hash = $1, must_change_password = false, token_version = token_version + 1, updated_at = now()
           WHERE id = $2 RETURNING *`,
          [hash, user.id],
        ))!;
        await audit(q, ctxFrom(req), { entity: 'auth', id: user.id, action: 'password_change', summary: `${user.email} changed their password` });
        return updated;
      });
      // Rotating token_version signs out other sessions; re-issue this one.
      res.cookie(SESSION_COOKIE, signSession(fresh.id, fresh.token_version), cookieOptions());
      res.json({ user: toAuthUser(fresh) });
    }),
  );

  return r;
}
