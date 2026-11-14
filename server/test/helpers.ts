import request from 'supertest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/auth.js';
import { migrate, openDatabase, type DB } from '../src/db/index.js';
import type { Role } from '../src/shared/constants.js';

export const PASSWORD = 'Password123';
const H = { 'X-Requested-With': 'fetch' };

export async function setup() {
  const db = await openDatabase(':memory:');
  await migrate(db);
  const app = createApp(db);
  const hash = await hashPassword(PASSWORD);
  const add = (email: string, role: Role, mustChange = false) =>
    db.query('INSERT INTO users (email, name, role, password_hash, must_change_password) VALUES ($1, $2, $3, $4, $5)', [
      email,
      email.split('@')[0],
      role,
      hash,
      mustChange,
    ]);
  await add('super@t.io', 'super_admin');
  await add('academic@t.io', 'academic_admin');
  await add('placement@t.io', 'placement_admin');
  await add('committee@t.io', 'committee_member');
  await add('newbie@t.io', 'academic_admin', true);

  const wrap = (agent: ReturnType<typeof request.agent>) => ({
    agent,
    get: (url: string) => agent.get(url),
    post: (url: string, body?: object) => agent.post(url).set(H).send(body ?? {}),
    put: (url: string, body: object) => agent.put(url).set(H).send(body),
    del: (url: string) => agent.delete(url).set(H),
  });

  async function login(email: string, password = PASSWORD) {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').set(H).send({ email, password });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return wrap(agent);
  }

  /** An anonymous batch visitor. */
  const visitor = () => wrap(request.agent(app));

  return { db, app, login, visitor };
}

export type Client = ReturnType<Awaited<ReturnType<typeof setup>>['visitor']>;

export const datesFor = (db: DB, classId: number) =>
  db.query<Record<string, unknown>>('SELECT * FROM important_dates WHERE class_id = $1', [classId]);
