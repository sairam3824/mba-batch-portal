import fs from 'node:fs';
import path from 'node:path';

/** Minimal .env loader so local runs need no dotenv dependency. Vercel injects env directly. */
function loadDotEnv() {
  for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '..', '.env')]) {
    if (!fs.existsSync(file)) continue;
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
    break;
  }
}
loadDotEnv();

const env = process.env;
const isProd = env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production';
/** Any Vercel deployment (production *or* preview) gets production-grade security. */
const isDeployed = isProd || !!env.VERCEL;
const isTest = env.NODE_ENV === 'test' || env.VITEST === 'true';
const DEV_SECRET = 'dev-only-insecure-secret-do-not-use-in-production';

function jwtSecret(): string {
  const s = env.JWT_SECRET;
  if (isDeployed && (!s || s === 'change-me' || s.length < 32)) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters in production');
  }
  return s && s !== 'change-me' ? s : DEV_SECRET;
}

if (isDeployed && !env.DATABASE_URL) throw new Error('DATABASE_URL (Supabase connection string) is required in production');

export const config = {
  isProd,
  isTest,
  port: Number(env.PORT ?? 4000),
  jwtSecret: jwtSecret(),
  sessionTtlSeconds: Number(env.SESSION_TTL_SECONDS ?? 60 * 60 * 12),
  databaseUrl: env.DATABASE_URL || undefined,
  isDeployed,
  cookieSecure: isDeployed ? true : env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
  /** Optional PEM of Supabase's CA (Database settings → SSL certificate) for full TLS verification. */
  databaseCaCert: env.DATABASE_CA_CERT?.replace(/\\n/g, '\n') || undefined,
  staticDir: env.STATIC_DIR ?? path.resolve(process.cwd(), '..', 'web', 'dist'),
  supabase: {
    url: env.SUPABASE_URL ?? '',
    /** Secret key (sb_secret_…, or legacy service_role) used only server-side to send Realtime broadcasts. */
    key: env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || '',
    channel: env.REALTIME_CHANNEL ?? 'portal-changes',
  },
  bootstrapAdmin: {
    email: env.BOOTSTRAP_ADMIN_EMAIL ?? 'admin@batch.local',
    username: env.BOOTSTRAP_ADMIN_USERNAME || 'admin',
    password: env.BOOTSTRAP_ADMIN_PASSWORD ?? 'ChangeMe!2026',
    name: env.BOOTSTRAP_ADMIN_NAME ?? 'Super Admin',
  },
  loginThrottle: { maxFailures: 8, windowMinutes: 15 },
  /** Hard cap on active sign-in accounts (admins + committee members). */
  maxAccounts: Math.max(1, Number(env.MAX_ACCOUNTS ?? 10)),
  bcryptRounds: isTest ? 4 : 12,
};
