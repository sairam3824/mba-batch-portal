import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/lib/time.js';
import { PASSWORD, setup, type Client } from './helpers.js';

const day = (n: number) => addDays(todayIST(), n);
const H = { 'X-Requested-With': 'fetch' };
const cls = {
  course_name: 'Marketing',
  course_code: 'G503',
  faculty: 'Prof. B',
  date: day(2),
  start_time: '11:30',
  end_time: '12:45',
  venue: 'LT-2',
  class_type: 'lecture',
};
const event = (visibility: 'batch' | 'committee') => ({
  title: `${visibility} event`,
  event_type: visibility === 'batch' ? 'company_session' : 'committee_meeting',
  company: 'Acme',
  date: day(3),
  start_time: '18:00',
  end_time: '19:00',
  venue: 'Auditorium',
  description: 'desc',
  confidential_notes: 'secret notes',
  visibility,
});

describe('public access and role-based permissions', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  let superA: Client, academic: Client, placement: Client, committee: Client, visitor: Client;

  beforeAll(async () => {
    ctx = await setup();
    superA = await ctx.login('super@t.io');
    academic = await ctx.login('academic@t.io');
    placement = await ctx.login('placement@t.io');
    committee = await ctx.login('committee@t.io');
    visitor = ctx.visitor();
  });
  afterAll(() => ctx.db.close());

  it('lets anyone read batch information without signing in', async () => {
    for (const url of ['/api/dashboard', '/api/classes', '/api/important-dates', '/api/placement', '/api/announcements', '/api/classes/courses']) {
      expect((await visitor.get(url)).status, url).toBe(200);
    }
    expect((await visitor.get('/api/auth/me')).body.user).toBeNull();
  });

  it('requires sign-in for every write and admin endpoint', async () => {
    expect((await visitor.post('/api/classes', cls)).status).toBe(401);
    expect((await visitor.post('/api/important-dates', { title: 'x', category: 'holiday', date: day(1) })).status).toBe(401);
    expect((await visitor.post('/api/placement', event('batch'))).status).toBe(401);
    expect((await visitor.post('/api/announcements', { title: 'a', body: 'b', category: 'general' })).status).toBe(401);
    expect((await visitor.get('/api/users')).status).toBe(401);
    expect((await visitor.get('/api/audit')).status).toBe(401);
  });

  it('rejects bad credentials without revealing which part was wrong', async () => {
    const a = await request(ctx.app).post('/api/auth/login').set(H).send({ email: 'nobody@t.io', password: PASSWORD });
    const b = await request(ctx.app).post('/api/auth/login').set(H).send({ email: 'academic@t.io', password: 'wrong' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
  });

  it('requires the CSRF header on mutations', async () => {
    expect((await academic.agent.post('/api/classes').send(cls)).status).toBe(403);
  });

  it('lets only academic/super admins manage the timetable and academic dates', async () => {
    expect((await committee.post('/api/classes', cls)).status).toBe(403);
    expect((await placement.post('/api/classes', cls)).status).toBe(403);
    expect((await academic.post('/api/classes', cls)).status).toBe(201);
    expect((await superA.post('/api/classes', cls)).status).toBe(201);
    expect((await placement.post('/api/important-dates', { title: 'x', category: 'holiday', date: day(1) })).status).toBe(403);
  });

  it('lets only placement/super admins manage placement events', async () => {
    expect((await academic.post('/api/placement', event('batch'))).status).toBe(403);
    expect((await committee.post('/api/placement', event('batch'))).status).toBe(403);
    expect((await placement.post('/api/placement', event('batch'))).status).toBe(201);
    expect((await superA.post('/api/placement', event('committee'))).status).toBe(201);
  });

  it('hides committee-only events and confidential notes from the public', async () => {
    const pub = await visitor.get(`/api/placement?from=${day(0)}&to=${day(10)}`);
    expect(pub.body.events.map((e: { visibility: string }) => e.visibility)).toEqual(['batch']);
    expect(pub.body.events[0].confidential_notes).toBeNull();

    const c = await committee.get(`/api/placement?from=${day(0)}&to=${day(10)}`);
    expect(c.body.events).toHaveLength(2);
    expect(c.body.events.every((e: { confidential_notes: string }) => e.confidential_notes === 'secret notes')).toBe(true);

    // Academic admins are not committee members.
    const a = await academic.get(`/api/placement?from=${day(0)}&to=${day(10)}`);
    expect(a.body.events).toHaveLength(1);

    const hiddenId = c.body.events.find((e: { visibility: string }) => e.visibility === 'committee').id;
    expect((await visitor.get(`/api/placement/${hiddenId}`)).status).toBe(404);
    const dash = await visitor.get('/api/dashboard');
    expect(dash.body.placement.every((e: { visibility: string }) => e.visibility === 'batch')).toBe(true);
  });

  it('defaults new placement events to committee-only', async () => {
    const { title, event_type, date } = event('batch');
    expect((await placement.post('/api/placement', { title, event_type, date })).body.event.visibility).toBe('committee');
  });

  it('scopes announcements by category and audience', async () => {
    expect((await academic.post('/api/announcements', { title: 'a', body: 'b', category: 'placement' })).status).toBe(403);
    expect((await placement.post('/api/announcements', { title: 'a', body: 'b', category: 'academic' })).status).toBe(403);
    expect((await academic.post('/api/announcements', { title: 'g', body: 'b', category: 'general' })).status).toBe(403);
    expect((await committee.post('/api/announcements', { title: 'a', body: 'b', category: 'placement' })).status).toBe(403);
    expect((await academic.post('/api/announcements', { title: 'Acad', body: 'b', category: 'academic' })).status).toBe(201);
    expect((await placement.post('/api/announcements', { title: 'Internal', body: 'b', category: 'placement', audience: 'committee' })).status).toBe(201);
    expect((await academic.post('/api/announcements', { title: 'x', body: 'b', category: 'academic', audience: 'committee' })).status).toBe(400);

    expect((await visitor.get('/api/announcements')).body.announcements.map((a: { title: string }) => a.title)).toEqual(['Acad']);
    expect((await committee.get('/api/announcements')).body.announcements).toHaveLength(2);
  });

  it('restricts user management and audit scope', async () => {
    expect((await academic.get('/api/users')).status).toBe(403);
    expect((await committee.get('/api/audit')).status).toBe(403);
    const pl = await placement.get('/api/audit');
    expect(pl.body.entries.every((e: { entity_type: string }) => ['placement_event', 'announcement'].includes(e.entity_type))).toBe(true);
    expect((await academic.get('/api/audit?entity=auth')).body.entries).toEqual([]);
    expect((await superA.get('/api/users')).body.users.length).toBe(5);
  });
});

describe('admin sign-in log', () => {
  it('records sign-ins, failures, sign-outs and password changes with IP and browser', async () => {
    const ctx = await setup();
    await request(ctx.app).post('/api/auth/login').set(H).set('User-Agent', 'TestBrowser/1').send({ email: 'academic@t.io', password: 'nope' });
    const academic = await ctx.login('academic@t.io');
    await academic.post('/api/auth/logout');
    const admin = await ctx.login('super@t.io');

    const log = await admin.get('/api/audit?entity=auth');
    const actions = log.body.entries.map((e: { action: string }) => e.action);
    expect(actions).toEqual(['login', 'logout', 'login', 'login_failed']);
    const failed = log.body.entries.at(-1);
    expect(failed).toMatchObject({ actor_email: 'academic@t.io', user_agent: 'TestBrowser/1' });
    expect(failed.ip).toBeTruthy();
    expect(failed.summary).toMatch(/wrong password/);

    // Each admin can see their own recent sign-in activity.
    const mine = await admin.get('/api/auth/activity');
    expect(mine.body.entries[0].action).toBe('login');
    await ctx.db.close();
  });

  it('throttles repeated failed sign-ins using the stored log', async () => {
    const ctx = await setup();
    const attempt = () => request(ctx.app).post('/api/auth/login').set(H).send({ email: 'placement@t.io', password: 'wrong-password' });
    for (let i = 0; i < 8; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
    // Even the correct password is refused while throttled.
    const ok = await request(ctx.app).post('/api/auth/login').set(H).send({ email: 'placement@t.io', password: PASSWORD });
    expect(ok.status).toBe(429);
    const { n } = (await ctx.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = 'login_blocked'"))[0];
    expect(n).toBe(2);
    await ctx.db.close();
  });
});

describe('account administration', () => {
  it('creates admins, forces password change, and revokes access on deactivation', async () => {
    const ctx = await setup();
    const admin = await ctx.login('super@t.io');
    const created = await admin.post('/api/users', { email: 'Fresh@T.io', name: 'Fresh', role: 'academic_admin', password: 'TempPass123' });
    expect(created.status).toBe(201);
    expect(created.body.user.email).toBe('fresh@t.io');

    const agent = request.agent(ctx.app);
    await agent.post('/api/auth/login').set(H).send({ email: 'fresh@t.io', password: 'TempPass123' });
    expect((await agent.post('/api/classes').set(H).send(cls)).status).toBe(403); // must change password first
    expect((await agent.get('/api/dashboard')).status).toBe(200); // public reads still work
    const changed = await agent.post('/api/auth/change-password').set(H).send({ current_password: 'TempPass123', new_password: 'BrandNew456' });
    expect(changed.status).toBe(200);
    expect((await agent.post('/api/classes').set(H).send(cls)).status).toBe(201);

    await admin.put(`/api/users/${created.body.user.id}`, { name: 'Fresh', role: 'academic_admin', active: false });
    expect((await agent.post('/api/classes').set(H).send(cls)).status).toBe(401);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
    await ctx.db.close();
  });

  it('applies role changes immediately', async () => {
    const ctx = await setup();
    const admin = await ctx.login('super@t.io');
    const committee = await ctx.login('committee@t.io');
    expect((await committee.post('/api/classes', cls)).status).toBe(403);
    const { id } = (await ctx.db.query<{ id: number }>("SELECT id FROM users WHERE email = 'committee@t.io'"))[0];
    await admin.put(`/api/users/${id}`, { name: 'c', role: 'academic_admin', active: true });
    expect((await committee.post('/api/classes', cls)).status).toBe(201);
    await ctx.db.close();
  });

  it('protects the last super admin', async () => {
    const ctx = await setup();
    const admin = await ctx.login('super@t.io');
    const { id } = (await ctx.db.query<{ id: number }>("SELECT id FROM users WHERE email = 'super@t.io'"))[0];
    expect((await admin.put(`/api/users/${id}`, { name: 'super', role: 'academic_admin', active: true })).status).toBe(400);
    expect((await admin.del(`/api/users/${id}`)).status).toBe(400);
    await ctx.db.close();
  });

  it('deletes accounts but keeps their history', async () => {
    const ctx = await setup();
    const admin = await ctx.login('super@t.io');
    const academic = await ctx.login('academic@t.io');
    await academic.post('/api/classes', cls);
    const { id } = (await ctx.db.query<{ id: number }>("SELECT id FROM users WHERE email = 'academic@t.io'"))[0];
    expect((await admin.del(`/api/users/${id}`)).status).toBe(204);
    const log = await admin.get('/api/audit?entity=class');
    // History is append-only: the deleted admin's id, name and email stay on their entries.
    expect(log.body.entries[0]).toMatchObject({ actor_id: id, actor_name: 'academic', actor_email: 'academic@t.io' });
    await ctx.db.close();
  });
});
