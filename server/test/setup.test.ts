import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/lib/time.js';
import { PASSWORD, setup, type Client } from './helpers.js';

const H = { 'X-Requested-With': 'fetch' };

describe('timetable master data (courses, classrooms, sessions)', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  let academic: Client, placement: Client, visitor: Client;
  beforeAll(async () => {
    ctx = await setup();
    academic = await ctx.login('academic@t.io');
    placement = await ctx.login('placement@t.io');
    visitor = ctx.visitor();
  });
  afterAll(() => ctx.db.close());

  it('lets academic admins manage courses, rooms and session slots', async () => {
    const course = await academic.post('/api/setup/courses', { course_code: 'g 505', course_name: 'Statistics & Basic Econometrics', default_faculty: 'Prof. S' });
    expect(course.status).toBe(201);
    expect(course.body.item.course_code).toBe('G505');
    expect((await academic.post('/api/setup/courses', { course_code: 'G505', course_name: 'Dup' })).status).toBe(409);

    expect((await academic.post('/api/setup/classrooms', { room: 'LT-1', building: 'Block A', capacity: 120 })).status).toBe(201);
    expect((await academic.post('/api/setup/classrooms', { room: 'lt-1' })).status).toBe(409); // case-insensitive
    expect((await academic.post('/api/setup/sessions', { label: 'Session 1', start_time: '09:00', end_time: '10:15' })).status).toBe(201);
    expect((await academic.post('/api/setup/sessions', { label: 'Bad', start_time: '10:00', end_time: '09:00' })).status).toBe(400);

    const id = course.body.item.id;
    const upd = await academic.put(`/api/setup/courses/${id}`, { course_code: 'G505', course_name: 'Statistics', default_faculty: null });
    expect(upd.body.item.course_name).toBe('Statistics');

    const all = await visitor.get('/api/setup');
    expect(all.body.courses).toHaveLength(1);
    expect(all.body.classrooms).toHaveLength(1);
    expect(all.body.sessions).toHaveLength(1);
    // Catalogue courses appear in the public course filter even before any class is scheduled.
    expect((await visitor.get('/api/classes/courses')).body.courses.map((c: { course_code: string }) => c.course_code)).toContain('G505');
  });

  it('bulk-imports and skips existing entries', async () => {
    const res = await academic.post('/api/setup/courses/bulk', {
      items: [
        { course_code: 'G501', course_name: 'Financial Accounting' },
        { course_code: 'G505', course_name: 'Already there' },
        { course_code: 'G503', course_name: 'Marketing Management' },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(2);
    expect(res.body.skipped).toHaveLength(1);
    const bad = await academic.post('/api/setup/classrooms/bulk', { items: [{ room: 'LT-9' }, { room: '' }] });
    expect(bad.status).toBe(409);
    expect(bad.body.error).toMatch(/Row 2/);
  });

  it('refuses edits from non-academic accounts', async () => {
    expect((await placement.post('/api/setup/courses', { course_code: 'X1', course_name: 'X' })).status).toBe(403);
    expect((await visitor.post('/api/setup/classrooms', { room: 'X' })).status).toBe(401);
  });

  it('keeps an optional session topic on classes', async () => {
    const base = { course_name: 'Statistics', course_code: 'G505', faculty: 'Prof. S', date: addDays(todayIST(), 3), start_time: '09:00', end_time: '10:15', venue: 'LT-1', class_type: 'lecture' };
    const without = await academic.post('/api/classes', base);
    expect(without.status).toBe(201);
    expect(without.body.class.topic).toBeNull();
    const withTopic = await academic.post('/api/classes', { ...base, start_time: '10:30', end_time: '11:45', topic: 'Hypothesis testing: t-tests' });
    expect(withTopic.body.class.topic).toBe('Hypothesis testing: t-tests');
  });
});

describe('usernames', () => {
  it('signs in with username or email and enforces unique usernames', async () => {
    const ctx = await setup();
    const admin = await ctx.login('super@t.io');
    const created = await admin.post('/api/users', { email: 'priya@t.io', username: 'Priya.R', name: 'Priya', role: 'academic_admin', password: 'TempPass123' });
    expect(created.status).toBe(201);
    expect(created.body.user.username).toBe('priya.r');
    expect((await admin.post('/api/users', { email: 'other@t.io', username: 'priya.r', name: 'O', role: 'academic_admin', password: 'TempPass123' })).status).toBe(409);
    expect((await admin.post('/api/users', { email: 'x@t.io', username: 'no spaces', name: 'O', role: 'academic_admin', password: 'TempPass123' })).status).toBe(400);

    const byUsername = await request(ctx.app).post('/api/auth/login').set(H).send({ login: 'PRIYA.R', password: 'TempPass123' });
    expect(byUsername.status).toBe(200);
    const byEmail = await request(ctx.app).post('/api/auth/login').set(H).send({ login: 'priya@t.io', password: 'TempPass123' });
    expect(byEmail.status).toBe(200);

    // Failed username attempts are logged (and throttled) against the account's email.
    await request(ctx.app).post('/api/auth/login').set(H).send({ login: 'priya.r', password: 'wrong' });
    const log = await admin.get('/api/audit?entity=auth&action=login_failed');
    expect(log.body.entries[0].actor_email).toBe('priya@t.io');
    await ctx.db.close();
    void PASSWORD;
  });
});

describe('tentative placement dates', () => {
  it('supports a week or month window and later confirmation', async () => {
    const ctx = await setup();
    const placement = await ctx.login('placement@t.io');
    const visitor = ctx.visitor();
    const base = { title: 'PPT: Acme Consulting', event_type: 'company_session', company: 'Acme', visibility: 'batch' };

    const week = await placement.post('/api/placement', { ...base, date_precision: 'week', date: '2030-12-01' });
    expect(week.status).toBe(201);
    expect(week.body.event).toMatchObject({ date_precision: 'week', date: '2030-12-01', end_date: '2030-12-07' });

    const month = await placement.post('/api/placement', { ...base, title: 'Final placements', date_precision: 'month', date: '2031-01-17' });
    expect(month.body.event).toMatchObject({ date: '2031-01-01', end_date: '2031-01-31' });

    // A range starting mid-week still finds the tentative event.
    const mid = await visitor.get('/api/placement?from=2030-12-04&to=2030-12-05');
    expect(mid.body.events.map((e: { id: number }) => e.id)).toEqual([week.body.event.id]);

    // Reschedule is for confirmed dates; tentative ones are confirmed via edit.
    expect((await placement.post(`/api/placement/${week.body.event.id}/reschedule`, { date: '2030-12-03' })).status).toBe(400);
    const confirmed = await placement.put(`/api/placement/${week.body.event.id}`, { ...base, date_precision: 'exact', date: '2030-12-03', start_time: '18:00', end_time: '19:30' });
    expect(confirmed.body.event).toMatchObject({ date_precision: 'exact', date: '2030-12-03', end_date: null, start_time: '18:00' });

    // Rescheduling a confirmed event and then moving it back clears the reschedule.
    const id = week.body.event.id;
    const moved = await placement.post(`/api/placement/${id}/reschedule`, { date: '2030-12-05', start_time: '18:00', end_time: '19:30', reason: 'Clash' });
    expect(moved.body.event).toMatchObject({ status: 'rescheduled', original_date: '2030-12-03', original_start_time: '18:00' });
    const back = await placement.post(`/api/placement/${id}/reschedule`, { date: '2030-12-03', start_time: '18:00', end_time: '19:30' });
    expect(back.body.event).toMatchObject({ status: 'scheduled', original_date: null, original_start_time: null, status_reason: null });

    // The database rejects inconsistent windows even if the API were bypassed.
    await expect(ctx.db.query("UPDATE placement_events SET end_date = '2030-11-01' WHERE id = $1", [month.body.event.id])).rejects.toThrow();
    await ctx.db.close();
  });
});
