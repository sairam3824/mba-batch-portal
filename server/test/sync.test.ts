import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/lib/time.js';
import { datesFor, setup, type Client } from './helpers.js';
import type { DB } from '../src/db/index.js';

const day = (n: number) => addDays(todayIST(), n);

const quizClass = () => ({
  course_name: 'Statistics & Basic Econometrics',
  course_code: 'g505',
  faculty: 'Prof. S',
  date: day(6),
  start_time: '09:00',
  end_time: '09:50',
  venue: 'LT-1',
  class_type: 'lecture',
  notes: null,
  activity_type: 'quiz',
  activity_description: 'Quiz on Hypothesis Testing.',
});

describe('class activity → Important Dates synchronisation', () => {
  let db: DB;
  let admin: Client;
  let student: Client;

  beforeEach(async () => {
    const ctx = await setup();
    db = ctx.db;
    admin = await ctx.login('academic@t.io');
    student = ctx.visitor(); // the batch reads without signing in
  });
  afterEach(() => db.close());

  it('runs the spec example end to end', async () => {
    // 1. create
    const created = await admin.post('/api/classes', quizClass());
    expect(created.status).toBe(201);
    const cls = created.body.class;
    expect(cls.course_code).toBe('G505');

    // timetable shows it with the activity
    const tt = await student.get(`/api/classes?from=${day(0)}&to=${day(13)}`);
    const row = tt.body.classes.find((c: { id: number }) => c.id === cls.id);
    expect(row.activity_type).toBe('quiz');
    expect(row.important_date_id).toBeTypeOf('number');

    // 3/4. important date exists and links back to the class
    const dates = await student.get(`/api/important-dates?from=${day(0)}&to=${day(30)}`);
    const linked = dates.body.dates.filter((d: { class_id: number }) => d.class_id === cls.id);
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({
      category: 'quiz',
      title: 'Quiz: Statistics & Basic Econometrics',
      date: day(6),
      start_time: '09:00',
      course_code: 'G505',
      description: 'Quiz on Hypothesis Testing.',
      status: 'active',
    });

    // 5. moving the class moves the date
    const moved = await admin.put(`/api/classes/${cls.id}`, { ...quizClass(), date: day(8), start_time: '10:00', end_time: '10:50' });
    expect(moved.status).toBe(200);
    expect(await datesFor(db, cls.id)).toHaveLength(1);
    expect((await datesFor(db, cls.id))[0]).toMatchObject({ date: day(8), start_time: '10:00' });

    // reschedule endpoint too, and remember the original slot
    const res = await admin.post(`/api/classes/${cls.id}/reschedule`, { date: day(9), start_time: '11:00', end_time: '11:50', reason: 'Faculty travel' });
    expect(res.body.class).toMatchObject({ status: 'rescheduled', original_date: day(8), original_start_time: '10:00' });
    expect((await datesFor(db, cls.id))[0]).toMatchObject({ date: day(9), start_time: '11:00' });

    // 6a. cancelling the class marks the date cancelled
    await admin.post(`/api/classes/${cls.id}/cancel`, { reason: 'Faculty unwell' });
    expect((await datesFor(db, cls.id))[0].status).toBe('cancelled');
    await admin.post(`/api/classes/${cls.id}/restore`);
    expect((await datesFor(db, cls.id))[0].status).toBe('active');

    // 6b. removing the activity removes the date
    await admin.put(`/api/classes/${cls.id}`, { ...quizClass(), activity_type: null, activity_description: null });
    expect(await datesFor(db, cls.id)).toHaveLength(0);

    // re-adding creates exactly one again
    await admin.put(`/api/classes/${cls.id}`, { ...quizClass(), activity_type: 'assignment', activity_description: 'Submit PS3' });
    expect(await datesFor(db, cls.id)).toHaveLength(1);
    expect((await datesFor(db, cls.id))[0]).toMatchObject({ category: 'assignment', title: 'Assignment: Statistics & Basic Econometrics' });

    // 6c. deleting the class deletes the date
    expect((await admin.del(`/api/classes/${cls.id}`)).status).toBe(204);
    expect(await datesFor(db, cls.id)).toHaveLength(0);
  });

  it('never creates duplicate entries for one class activity', async () => {
    const { body } = await admin.post('/api/classes', quizClass());
    for (let i = 0; i < 5; i++) {
      await admin.put(`/api/classes/${body.class.id}`, { ...quizClass(), activity_description: `rev ${i}` });
    }
    expect(await datesFor(db, body.class.id)).toHaveLength(1);
    expect((await datesFor(db, body.class.id))[0].description).toBe('rev 4');
    // the DB itself enforces it too
    await expect(
      db.query("INSERT INTO important_dates (class_id, title, category, date) VALUES ($1, 'dup', 'quiz', '2030-01-01')", [body.class.id]),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it('does not create a date for classes without an activity', async () => {
    const { body } = await admin.post('/api/classes', { ...quizClass(), activity_type: null });
    expect(await datesFor(db, body.class.id)).toHaveLength(0);
    expect(body.class.activity_description).toBeNull();
  });

  it('refuses direct edits of class-linked dates', async () => {
    const { body } = await admin.post('/api/classes', quizClass());
    const linkedId = (await datesFor(db, body.class.id))[0].id;
    const put = await admin.put(`/api/important-dates/${linkedId}`, { title: 'x', category: 'quiz', date: day(1) });
    expect(put.status).toBe(409);
    expect((await admin.del(`/api/important-dates/${linkedId}`)).status).toBe(409);
  });

  it('supports standalone important dates with filters', async () => {
    const exam = await admin.post('/api/important-dates', {
      title: 'Mid-term Examinations',
      category: 'examination',
      date: day(10),
      end_date: day(14),
      description: 'Seat plan TBA',
    });
    expect(exam.status).toBe(201);
    await admin.post('/api/important-dates', { title: 'Elective registration', category: 'registration', date: day(3), start_time: '23:59' });
    await admin.post('/api/classes', quizClass());

    const all = await student.get(`/api/important-dates?from=${day(0)}&to=${day(30)}`);
    expect(all.body.dates).toHaveLength(3);

    const onlyExam = await student.get(`/api/important-dates?from=${day(0)}&to=${day(30)}&category=examination`);
    expect(onlyExam.body.dates.map((d: { title: string }) => d.title)).toEqual(['Mid-term Examinations']);

    const byCourse = await student.get(`/api/important-dates?from=${day(0)}&to=${day(30)}&course=g505`);
    expect(byCourse.body.dates).toHaveLength(1);

    // multi-day events overlap a window that starts mid-way through them
    const mid = await student.get(`/api/important-dates?from=${day(12)}&to=${day(12)}`);
    expect(mid.body.dates.map((d: { title: string }) => d.title)).toEqual(['Mid-term Examinations']);

    const search = await student.get(`/api/important-dates?from=${day(0)}&to=${day(30)}&q=elective`);
    expect(search.body.dates).toHaveLength(1);
  });

  it('rejects invalid class input', async () => {
    const bad = await admin.post('/api/classes', { ...quizClass(), end_time: '08:00' });
    expect(bad.status).toBe(400);
    expect(bad.body.details[0].path).toBe('end_time');
    expect((await admin.post('/api/classes', { ...quizClass(), date: '2026-02-30' })).status).toBe(400);
    expect((await admin.post('/api/classes', { ...quizClass(), activity_type: 'party' })).status).toBe(400);
  });

  it('warns about overlapping classes', async () => {
    await admin.post('/api/classes', quizClass());
    const second = await admin.post('/api/classes', { ...quizClass(), course_code: 'G501', start_time: '09:30', end_time: '10:30', activity_type: null });
    expect(second.body.warnings).toHaveLength(1);
  });

  it('rejects stale updates (optimistic concurrency)', async () => {
    const { body } = await admin.post('/api/classes', quizClass());
    await admin.put(`/api/classes/${body.class.id}`, { ...quizClass(), venue: 'LT-2', version: 1 });
    const stale = await admin.put(`/api/classes/${body.class.id}`, { ...quizClass(), venue: 'LT-3', version: 1 });
    expect(stale.status).toBe(409);
  });

  it('records modification history for classes and synced dates', async () => {
    const { body } = await admin.post('/api/classes', quizClass());
    await admin.put(`/api/classes/${body.class.id}`, { ...quizClass(), venue: 'LT-9' });
    const log = await admin.get(`/api/audit?entity=class&entity_id=${body.class.id}`);
    expect(log.body.entries.map((e: { action: string }) => e.action)).toEqual(['update', 'create']);
    expect(log.body.entries[0].before.venue).toBe('LT-1');
    expect(log.body.entries[0].after.venue).toBe('LT-9');
    const dateLog = await admin.get('/api/audit?entity=important_date');
    expect(dateLog.body.entries.some((e: { action: string }) => e.action === 'auto_create')).toBe(true);
  });
});

describe('recurring classes', () => {
  it('creates and removes a series', async () => {
    const ctx = await setup();
    const admin = await ctx.login('academic@t.io');
    // 2030-01-07 is a Monday
    const res = await admin.post('/api/classes/series', {
      course_name: 'Financial Accounting',
      course_code: 'G501',
      faculty: 'Prof. K',
      venue: 'LT-1',
      start_time: '10:00',
      end_time: '11:15',
      class_type: 'lecture',
      days_of_week: [1, 3],
      start_date: '2030-01-07',
      end_date: '2030-01-20',
      skip_dates: ['2030-01-16'],
    });
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(3); // 7, 9, 14 (16 skipped)

    const list = await admin.get('/api/classes?from=2030-01-01&to=2030-01-31');
    expect(list.body.classes.map((c: { date: string }) => c.date)).toEqual(['2030-01-07', '2030-01-09', '2030-01-14']);

    // edit one occurrence and propagate shared fields to the rest
    const first = list.body.classes[0];
    const upd = await admin.put(`/api/classes/${first.id}`, { ...first, venue: 'LT-5', activity_type: null, scope: 'future' });
    expect(upd.body.series_updated).toBe(2);
    const after = await admin.get('/api/classes?from=2030-01-01&to=2030-01-31');
    expect(after.body.classes.every((c: { venue: string }) => c.venue === 'LT-5')).toBe(true);

    const del = await admin.del(`/api/classes/series/${res.body.series_id}?from=2030-01-09`);
    expect(del.body).toMatchObject({ removed: 2, remaining: 1 });
    const series = await ctx.db.query<{ end_date: string }>('SELECT end_date FROM class_series WHERE id = $1', [res.body.series_id]);
    expect(series[0].end_date).toBe('2030-01-08');

    // A cut-off after the series has ended removes nothing and must not extend it.
    const late = await admin.del(`/api/classes/series/${res.body.series_id}?from=2030-06-01`);
    expect(late.body).toMatchObject({ removed: 0, remaining: 1 });
    const unchanged = await ctx.db.query<{ end_date: string }>('SELECT end_date FROM class_series WHERE id = $1', [res.body.series_id]);
    expect(unchanged[0].end_date).toBe('2030-01-08');
    await ctx.db.close();
  });
});
