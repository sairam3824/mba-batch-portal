// npm run db:migrate | db:seed | db:status — against DATABASE_URL (Supabase) or local PGlite.
import { config } from '../config.js';
import { migrate, migrationFiles, openDatabase, type DB } from './index.js';
import { ensureBootstrapAdmin, seedDemo } from './seed.js';

const TABLES = ['users', 'classes', 'class_series', 'important_dates', 'placement_events', 'announcements', 'audit_log', 'change_log', 'courses', 'classrooms', 'session_slots'];

async function status(db: DB) {
  const t0 = Date.now();
  const [{ version }] = await db.query<{ version: string }>('SELECT version()');
  console.log(`[status] connected in ${Date.now() - t0} ms — ${version.split(',')[0]}`);
  const applied = new Set(
    (await db.query<{ name: string }>("SELECT name FROM schema_migrations").catch(() => [] as { name: string }[])).map((r) => r.name),
  );
  for (const m of migrationFiles()) console.log(`[status] migration ${applied.has(m.name) ? 'applied ' : 'PENDING '} ${m.name}`);
  const rls = await db.query<{ relname: string; relrowsecurity: boolean }>(
    `SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`,
    [TABLES],
  );
  for (const t of rls) {
    const { n } = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${t.relname}`))[0];
    console.log(`[status] ${t.relname.padEnd(18)} rows=${String(n).padEnd(6)} RLS=${t.relrowsecurity ? 'on' : 'OFF  <-- exposed through the Supabase API!'}`);
  }
  const admins = await db.query<{ role: string; n: number }>('SELECT role, count(*)::int AS n FROM users WHERE active GROUP BY role ORDER BY role').catch(() => []);
  console.log(`[status] active accounts: ${admins.map((a) => `${a.role}=${a.n}`).join(', ') || 'none'}`);
  console.log(`[status] realtime broadcast: ${config.supabase.url && config.supabase.key ? 'configured' : 'not configured (pages will poll)'}`);
}

const cmd = process.argv[2] ?? 'status';
const db = await openDatabase(config.databaseUrl, { caCert: config.databaseCaCert });
try {
  console.log(`[db] target: ${config.databaseUrl ? config.databaseUrl.replace(/\/\/([^:/@]+):[^@]+@/, '//$1:****@') : 'local PGlite (server/data/pglite)'}`);
  if (cmd === 'status') {
    await status(db);
  } else {
    await migrate(db);
    await ensureBootstrapAdmin(db);
    if (cmd === 'seed') await seedDemo(db);
    await status(db);
  }
} catch (e) {
  console.error(`[db] ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
