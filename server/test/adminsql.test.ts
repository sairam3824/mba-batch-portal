import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db/index.js';

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'admins-insert.sql');
const H = { 'X-Requested-With': 'fetch' };

describe('`npm run admins -- sql` (accounts via the Supabase SQL Editor)', () => {
  it('produces SQL with only password hashes that works after setup.sql', async () => {
    const csv = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'admins-')), 'a.csv');
    fs.writeFileSync(csv, "name,email,role,username,password\nTest Admin,test.admin@college.edu,super_admin,testadmin,\nO'Brien,ob@college.edu,placement_admin,obrien,MyOwnPass123\n");
    try {
      const stdout = execFileSync(path.join(ROOT, 'node_modules/.bin/tsx'), ['src/db/admins.ts', 'sql', csv], {
        cwd: path.resolve(__dirname, '..'),
        env: { ...process.env, DATABASE_URL: '', VITEST: '' },
        encoding: 'utf8',
      });
      const generated = stdout.match(/testadmin.*?'([A-Za-z0-9]{16})'/)?.[1];
      expect(generated).toBeTruthy();

      const sql = fs.readFileSync(OUT, 'utf8');
      expect(sql).not.toContain('MyOwnPass123');
      expect(sql).not.toContain(generated!);
      expect(sql.match(/\$2[aby]\$/g)).toHaveLength(2);

      const db = await openDatabase(':memory:');
      await db.exec(fs.readFileSync(path.join(ROOT, 'supabase/setup.sql'), 'utf8'));
      await db.exec(sql);
      const app = createApp(db);
      const a = await request(app).post('/api/auth/login').set(H).send({ login: 'testadmin', password: generated });
      expect(a.status).toBe(200);
      expect(a.body.user).toMatchObject({ role: 'super_admin', must_change_password: true });
      expect((await request(app).post('/api/auth/login').set(H).send({ login: 'ob@college.edu', password: 'MyOwnPass123' })).status).toBe(200);

      // Running the same file again adds nobody (existing accounts are skipped).
      await db.exec(sql);
      expect((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users'))[0].n).toBe(2);
      // The insert is captured by the change log even though it bypassed the portal.
      const log = await db.query<{ actor: string }>("SELECT actor FROM change_log WHERE table_name = 'users'");
      expect(log[0].actor).toMatch(/^direct database access/);
      await db.close();
    } finally {
      fs.rmSync(OUT, { force: true });
    }
  }, 60_000);
});
