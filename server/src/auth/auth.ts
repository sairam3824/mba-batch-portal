import type { Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { config } from '../config.js';
import { one, type DB } from '../db/index.js';
import type { AnnouncementCategory, Role } from '../shared/constants.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export const SESSION_COOKIE = 'bp_session';

export interface AuthUser {
  id: number;
  email: string;
  username: string | null;
  name: string;
  role: Role;
  must_change_password: boolean;
}

interface TokenPayload {
  sub: number;
  tv: number;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, config.bcryptRounds);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export function signSession(userId: number, tokenVersion: number): string {
  return jwt.sign({ sub: userId, tv: tokenVersion } satisfies TokenPayload, config.jwtSecret, {
    expiresIn: config.sessionTtlSeconds,
    algorithm: 'HS256',
  });
}

export const cookieOptions = () => ({
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'lax' as const,
  path: '/',
  maxAge: config.sessionTtlSeconds * 1000,
});

export interface UserRow {
  id: number;
  email: string;
  username: string | null;
  name: string;
  role: Role;
  must_change_password: boolean;
  active: boolean;
  token_version: number;
  password_hash?: string;
}

export const toAuthUser = (row: UserRow): AuthUser => ({
  id: row.id,
  email: row.email,
  username: row.username ?? null,
  name: row.name,
  role: row.role,
  must_change_password: !!row.must_change_password,
});

/**
 * Optional authentication. Visitors without a session browse the public batch
 * information; a valid session cookie resolves to a live user record on every
 * request, so role changes, deactivation and password resets apply instantly.
 */
export function authenticate(db: DB): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) return next();
    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as unknown as TokenPayload;
    } catch {
      return next(); // expired / invalid -> anonymous
    }
    one<UserRow>(db, 'SELECT id, email, username, name, role, must_change_password, active, token_version FROM users WHERE id = $1', [payload.sub])
      .then((row) => {
        if (row && row.active && row.token_version === payload.tv) req.user = toAuthUser(row);
        next();
      })
      .catch(next);
  };
}

/**
 * Accounts with a pending forced password change may only use /auth. On public
 * reads they are treated as anonymous; anything else is refused.
 */
export const restrictPending: RequestHandler = (req, _res, next) => {
  if (!req.user?.must_change_password) return next();
  if (req.method === 'GET') {
    req.user = undefined;
    return next();
  }
  next(forbidden('You must change your password before continuing'));
};

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

// ---- Permission policy (single source of truth) ----------------------------

export const can = {
  manageAcademics: (u?: AuthUser) => u?.role === 'super_admin' || u?.role === 'academic_admin',
  managePlacement: (u?: AuthUser) => u?.role === 'super_admin' || u?.role === 'placement_admin',
  manageUsers: (u?: AuthUser) => u?.role === 'super_admin',
  /** Committee-only placement events, confidential notes and committee announcements. */
  viewCommittee: (u?: AuthUser) => u?.role === 'super_admin' || u?.role === 'placement_admin' || u?.role === 'committee_member',
  manageAnnouncement: (u: AuthUser | undefined, category: AnnouncementCategory) => {
    if (!u) return false;
    if (u.role === 'super_admin') return true;
    if (category === 'academic') return u.role === 'academic_admin';
    if (category === 'placement') return u.role === 'placement_admin';
    return false;
  },
};

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
