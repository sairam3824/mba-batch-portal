import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentActor } from '../lib/actor.js';

/** First statement of every transaction: identify the actor to the change_log trigger. */
const ACTOR_SQL = "SELECT set_config('app.actor_id', $1, true), set_config('app.actor', $2, true)";
const actorParams = () => {
  const a = currentActor();
  return [a?.id != null ? String(a.id) : '', a?.label ?? ''];
};

/** Minimal query surface shared by node-postgres (Supabase) and PGlite (local/tests). */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface DB extends Queryable {
  /** Runs fn inside BEGIN/COMMIT on a single connection; rolls back on error. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/** First row or undefined. */
export async function one<T = Record<string, unknown>>(q: Queryable, sql: string, params?: unknown[]) {
  return (await q.query<T>(sql, params))[0];
}

async function openPostgres(url: string, caCert?: string): Promise<DB> {
  const pg = (await import('pg')).default;
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  // Supabase requires TLS. With the project CA configured we verify the
  // certificate fully; otherwise the channel is encrypted but unverified.
  const ssl = local ? undefined : caCert ? { ca: caCert, rejectUnauthorized: true } : { rejectUnauthorized: false };
  const pool = new pg.Pool({
    connectionString: url,
    // Serverless: keep few connections per instance; Supabase's pooler multiplexes.
    max: Number(process.env.DB_POOL_MAX ?? 3),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 8_000,
    // Fail fast instead of hanging until the serverless function times out.
    query_timeout: 10_000,
    // Transaction-mode pooler (port 6543) can't keep session state; we never rely on it.
    ssl,
  });
  pool.on('error', (err) => console.error('[db] idle client error', err));
  return {
    query: async (sql, params) => (await pool.query(sql, params as unknown[])).rows,
    exec: async (sql) => void (await pool.query(sql)),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(ACTOR_SQL, actorParams());
        const res = await fn({ query: async (sql, params) => (await client.query(sql, params as unknown[])).rows });
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir?: string): Promise<DB> {
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir);
  await db.waitReady;
  // PGlite is single-connection; serialise transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const wrap = <T>(fn: () => Promise<T>) => {
    const run = chain.then(fn, fn);
    chain = run.catch(() => undefined);
    return run;
  };
  return {
    query: (sql, params) => wrap(async () => (await db.query(sql, params)).rows as never),
    exec: (sql) => wrap(async () => void (await db.exec(sql))),
    tx: (fn) =>
      wrap(() =>
        db.transaction(async (t) => {
          await t.query(ACTOR_SQL, actorParams());
          return fn({ query: async (sql, params) => (await t.query(sql, params)).rows as never });
        }) as Promise<never>,
      ),
    close: () => db.close(),
  };
}

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../supabase/migrations');

export function migrationFiles(dir = MIGRATIONS_DIR) {
  // Support running from src/ (tsx) and dist/src/ (compiled).
  const candidates = [dir, path.resolve(dir, '..', '..', 'supabase', 'migrations'), path.resolve(process.cwd(), '..', 'supabase', 'migrations'), path.resolve(process.cwd(), 'supabase', 'migrations')];
  const found = candidates.find((d) => fs.existsSync(d));
  if (!found) throw new Error('supabase/migrations directory not found');
  return fs
    .readdirSync(found)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => ({ name: f, sql: fs.readFileSync(path.join(found, f), 'utf8') }));
}

export async function migrate(db: DB) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  await db.exec('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');
  const applied = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const m of migrationFiles()) {
    if (applied.has(m.name)) continue;
    if (!/^[\w.-]+\.sql$/.test(m.name)) throw new Error(`Unexpected migration file name: ${m.name}`);
    // One simple-protocol batch runs as a single implicit transaction, so a
    // failing migration leaves no partial schema and is not marked applied.
    await db.exec(`${m.sql}\n;INSERT INTO schema_migrations (name) VALUES ('${m.name}');`);
    if (!process.env.VITEST) console.log(`[db] applied ${m.name}`);
  }
}

/**
 * DATABASE_URL set  -> Supabase / any Postgres (production).
 * DATABASE_URL unset -> embedded PGlite in ./data/pglite (zero-setup local dev).
 * ':memory:'         -> in-memory PGlite (tests).
 */
export async function openDatabase(url: string | undefined, opts: { localDir?: string; caCert?: string } = {}): Promise<DB> {
  if (url === ':memory:') return openPglite();
  if (url) return openPostgres(url, opts.caCert);
  return openPglite(opts.localDir ?? path.resolve(process.cwd(), 'data', 'pglite'));
}
