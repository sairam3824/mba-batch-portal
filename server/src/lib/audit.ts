import type { Request } from 'express';
import type { Queryable } from '../db/index.js';
import type { AuthUser } from '../auth/auth.js';

export type AuditEntity =
  | 'class'
  | 'class_series'
  | 'important_date'
  | 'placement_event'
  | 'announcement'
  | 'user'
  | 'auth'
  | 'course'
  | 'classroom'
  | 'session_slot';

/** Request metadata recorded with each log entry for accountability. */
export interface AuditCtx {
  actor: AuthUser | null;
  ip?: string | null;
  userAgent?: string | null;
}

export function ctxFrom(req: Request, actor: AuthUser | null = req.user ?? null): AuditCtx {
  return { actor, ip: clientIp(req), userAgent: req.get('user-agent')?.slice(0, 300) ?? null };
}

/**
 * Real client IP. On Vercel, x-real-ip / x-vercel-forwarded-for are set by the
 * edge and cannot be spoofed by the client (unlike the left of x-forwarded-for).
 */
export function clientIp(req: Request): string | null {
  const v = process.env.VERCEL ? (req.get('x-vercel-forwarded-for') ?? req.get('x-real-ip')) : undefined;
  return (v?.split(',')[0].trim() || req.ip || null)?.slice(0, 64) ?? null;
}

export async function audit(
  q: Queryable,
  ctx: AuditCtx,
  entry: { entity: AuditEntity; id: number | null; action: string; summary: string; before?: unknown; after?: unknown; email?: string },
) {
  await q.query(
    `INSERT INTO audit_log (entity_type, entity_id, action, summary, actor_id, actor_name, actor_email, ip, user_agent, before_json, after_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb)`,
    [
      entry.entity,
      entry.id,
      entry.action,
      entry.summary,
      ctx.actor?.id ?? null,
      ctx.actor?.name ?? (entry.email ? null : 'system'),
      ctx.actor?.email ?? entry.email ?? null,
      ctx.ip ?? null,
      ctx.userAgent ?? null,
      entry.before === undefined ? null : JSON.stringify(entry.before),
      entry.after === undefined ? null : JSON.stringify(entry.after),
    ],
  );
}
