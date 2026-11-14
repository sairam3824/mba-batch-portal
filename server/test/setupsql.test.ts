import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, migrationFiles } from '../src/db/index.js';

const SETUP = path.resolve(__dirname, '../../supabase/setup.sql');

describe('supabase/setup.sql (one-file setup for the SQL Editor)', () => {
  it('contains every migration (run `npm run db:bundle` after adding one)', () => {
    const sql = fs.readFileSync(SETUP, 'utf8');
    for (const m of migrationFiles()) expect(sql, m.name).toContain(m.sql.trim());
  });

  it('builds the full schema and is safe to run twice', async () => {
    const db = await openDatabase(':memory:');
    const sql = fs.readFileSync(SETUP, 'utf8');
    await db.exec(sql);
    await db.exec(sql);
    const one = async (q: string) => (await db.query<{ n: number }>(q))[0].n;
    expect(await one('SELECT count(*)::int AS n FROM schema_migrations')).toBe(migrationFiles().length);
    expect(await one("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'")).toBe(12);
    expect(await one("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE '%\\_change\\_log'")).toBe(9);
    expect(
      await one(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
                 WHERE s.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`),
    ).toBe(0);
    await db.close();
  });
});
