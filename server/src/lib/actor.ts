import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';

/**
 * Who is making the current change. Every database transaction copies this
 * into transaction-local settings, so the change_log trigger can record the
 * signed-in admin rather than just the shared database role.
 */
export interface Actor {
  id: number | null;
  label: string;
}

const store = new AsyncLocalStorage<Actor>();

export const currentActor = () => store.getStore();
export const runAs = <T>(actor: Actor, fn: () => T) => store.run(actor, fn);

export const actorContext: RequestHandler = (req, _res, next) => {
  const u = req.user;
  store.run({ id: u?.id ?? null, label: u ? `${u.name} <${u.email}>` : `anonymous (${req.ip ?? 'unknown ip'})` }, next);
};
