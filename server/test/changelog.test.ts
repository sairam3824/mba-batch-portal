import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIST } from '../src/lib/time.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
const cls = { course_name: 'Marketing', course_code: 'G503', faculty: 'Prof. B', date: addDays(todayIST(), 2), start_time: '11:30', end_time: '12:45', venue: 'LT-2', class_type: 'lecture' };

describe('database change log (Supabase triggers)', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await setup();
  });
  afterEach(() => ctx.db.close());

  it('records every portal change with the signed-in admin', async () => {
    const academic = await ctx.login('academic@t.io');
    const { body } = await academic.post('/api/classes', { ...cls, activity_type: 'quiz' });
    await academic.put(`/api/classes/${body.class.id}`, { ...cls, venue: 'LT-9', activity_type: 'quiz' });

    const rows = await ctx.db.query<Record<string, unknown>>("SELECT * FROM change_log WHERE table_name = 'classes' ORDER BY id");
    expect(rows.map((r) => r.operation)).toEqual(['INSERT', 'UPDATE']);
    expect(rows[1]).toMatchObject({ row_id: body.class.id, changed_fields: ['venue'], actor: 'academic <academic@t.io>' });
    expect((rows[1].old_data as { venue: string }).venue).toBe('LT-2');
    expect((rows[1].new_data as { venue: string }).venue).toBe('LT-9');
    // The synced Important Date is captured too, attributed to the same admin.
    const synced = await ctx.db.query<{ actor: string }>("SELECT actor FROM change_log WHERE table_name = 'important_dates'");
    expect(synced.length).toBeGreaterThan(0);
    expect(synced.every((r) => r.actor === 'academic <academic@t.io>')).toBe(true);
  });

  it('records changes made directly in the database (e.g. Supabase Table Editor)', async () => {
    await ctx.db.query("UPDATE users SET name = 'Renamed outside the portal' WHERE email = 'placement@t.io'");
    const [row] = await ctx.db.query<Record<string, unknown>>("SELECT * FROM change_log WHERE table_name = 'users' ORDER BY id DESC LIMIT 1");
    expect(row.changed_fields).toEqual(['name']);
    expect(String(row.actor)).toMatch(/^direct database access/);
  });

  it('logs password changes without storing password hashes', async () => {
    const admin = await ctx.login('super@t.io');
    const { id } = (await ctx.db.query<{ id: number }>("SELECT id FROM users WHERE email = 'academic@t.io'"))[0];
    await admin.post(`/api/users/${id}/reset-password`, { password: 'NewTemp12345' });
    const [row] = await ctx.db.query<Record<string, unknown>>("SELECT * FROM change_log WHERE table_name = 'users' AND row_id = $1 ORDER BY id DESC LIMIT 1", [id]);
    expect(row.changed_fields).toEqual(expect.arrayContaining(['password_hash', 'must_change_password']));
    expect(JSON.stringify(row)).not.toMatch(/\$2[aby]\$/); // no bcrypt hash anywhere
    expect(row.actor).toBe('super <super@t.io>');
  });

  it('ignores bookkeeping-only updates such as the last sign-in time', async () => {
    const before = (await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM change_log'))[0].n;
    await ctx.login('placement@t.io');
    const after = (await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM change_log'))[0].n;
    expect(after).toBe(before);
  });

  it('makes both logs append-only', async () => {
    const academic = await ctx.login('academic@t.io');
    await academic.post('/api/classes', cls);
    await expect(ctx.db.query("UPDATE audit_log SET summary = 'tampered'")).rejects.toThrow(/append-only/);
    await expect(ctx.db.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(ctx.db.query('DELETE FROM change_log')).rejects.toThrow(/append-only/);
    await expect(ctx.db.query('TRUNCATE change_log')).rejects.toThrow(/append-only/);
  });

  it('shows the change log to super admins, scoped for other admins', async () => {
    const admin = await ctx.login('super@t.io');
    const academic = await ctx.login('academic@t.io');
    const placement = await ctx.login('placement@t.io');
    await academic.post('/api/classes', cls);
    const all = await admin.get('/api/audit/changes');
    expect(all.body.entries.some((e: { table_name: string }) => e.table_name === 'classes')).toBe(true);
    expect((await placement.get('/api/audit/changes?table=classes')).body.entries).toEqual([]);
    expect((await academic.get('/api/audit/changes?table=users')).body.entries).toEqual([]);
  });
});

describe('account limit', () => {
  it('allows at most 10 active accounts, including on reactivation', async () => {
    const ctx = await setup(); // 5 accounts exist
    const admin = await ctx.login('super@t.io');
    const add = (i: number) => admin.post('/api/users', { email: `a${i}@t.io`, name: `A${i}`, role: 'committee_member', password: 'TempPass123' });
    for (let i = 0; i < 5; i++) expect((await add(i)).status).toBe(201);
    const over = await add(99);
    expect(over.status).toBe(409);
    expect(over.body.error).toMatch(/at most 10/);

    const list = await admin.get('/api/users');
    expect(list.body).toMatchObject({ active_count: 10, max_accounts: 10 });

    // Deactivating frees a slot; reactivating beyond the cap is refused.
    const a0 = list.body.users.find((u: { email: string }) => u.email === 'a0@t.io');
    await admin.put(`/api/users/${a0.id}`, { name: 'A0', role: 'committee_member', active: false });
    expect((await add(100)).status).toBe(201);
    expect((await admin.put(`/api/users/${a0.id}`, { name: 'A0', role: 'committee_member', active: true })).status).toBe(409);
    await ctx.db.close();
  });
});
