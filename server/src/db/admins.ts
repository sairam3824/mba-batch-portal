// Manage portal accounts from the terminal (against DATABASE_URL, i.e. Supabase).
//
//   npm run admins -- list
//   npm run admins -- add --name "Priya Raman" --email priya@college.edu --role academic_admin [--username priya]
//   npm run admins -- import admins.csv        (columns: name,email,role[,username][,password]; header optional)
//   npm run admins -- sql admins.csv           writes admins-insert.sql for the Supabase SQL Editor
//                                              (contains only bcrypt hashes, never plain passwords)
//
// Each new account gets a random temporary password, printed once, which must
// be changed at first sign-in. Every account created here is written to the
// audit log and the database change log as "CLI".
import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from '../config.js';
import { runAs } from '../lib/actor.js';
import { accountInput, createAccount, type AccountInput } from '../modules/accounts.service.js';
import { ROLES } from '../shared/constants.js';
import { hashPassword } from '../auth/auth.js';
import { migrate, openDatabase } from './index.js';

function tempPassword() {
  // 16 chars from an unambiguous alphabet, guaranteed to contain letters and digits.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  for (;;) {
    const pw = Array.from(crypto.randomBytes(16), (b) => alphabet[b % alphabet.length]).join('');
    if (/\d/.test(pw) && /[A-Za-z]/.test(pw)) return pw;
  }
}

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function parseCsv(file: string): (Omit<AccountInput, 'password'> & { password?: string })[] {
  if (!file || !fs.existsSync(file)) throw new Error(`CSV file not found: ${file || '(none given)'}`);
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rows = lines.map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim().replace(/^"|"$/g, '')));
  if (rows[0]?.[1]?.toLowerCase() === 'email') rows.shift();
  return rows.map(([name, email, role, username, password]) => ({ name, email, role: role as AccountInput['role'], username: username || null, password: password || undefined }));
}

const cmd = process.argv[2];
if (!['list', 'add', 'import', 'sql'].includes(cmd ?? '')) {
  console.log('Usage:\n  npm run admins -- list\n  npm run admins -- add --name "Name" --email a@b.c --role academic_admin [--username name]\n  npm run admins -- import admins.csv\n  npm run admins -- sql admins.csv');
  console.log(`Roles: ${ROLES.join(', ')}`);
  process.exit(1);
}

/** Validates rows and fills in temporary passwords where none was given. */
function prepare(raw: (Partial<AccountInput> & { password?: string })[]) {
  return raw.map((r, i) => {
    const generated = !r.password;
    const parsed = accountInput.safeParse({ ...r, password: r.password ?? tempPassword() });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`Row ${i + 1} (${r.email ?? '?'}): ${issue.path.join('.')} ${issue.message}`);
    }
    return { ...parsed.data, generated };
  });
}

const lit = (v: string | null) => (v === null ? 'NULL' : `'${v.replace(/'/g, "''")}'`);

if (cmd === 'sql') {
  try {
    const accounts = prepare(parseCsv(process.argv[3] ?? ''));
    if (accounts.length > config.maxAccounts) throw new Error(`At most ${config.maxAccounts} accounts are allowed; the file has ${accounts.length}.`);
    const values = await Promise.all(
      accounts.map(async (a) => `  (${lit(a.email)}, ${lit(a.username)}, ${lit(a.name)}, ${lit(a.role)}, ${lit(await hashPassword(a.password))}, true)`),
    );
    const out = `-- Admin accounts for the Batch Portal. Paste into Supabase → SQL Editor → Run.
-- Contains bcrypt password HASHES only. Delete this file after running it.
-- Existing emails/usernames are skipped. Everyone must change their password at first sign-in.
BEGIN;
INSERT INTO users (email, username, name, role, password_hash, must_change_password) VALUES
${values.join(',\n')}
ON CONFLICT DO NOTHING;
DO $$ BEGIN
  IF (SELECT count(*) FROM users WHERE active) > ${config.maxAccounts} THEN
    RAISE EXCEPTION 'More than ${config.maxAccounts} active accounts; nothing was added.';
  END IF;
END $$;
COMMIT;
SELECT email, username, role, created_at FROM users ORDER BY created_at;
`;
    fs.writeFileSync('../admins-insert.sql', out, { mode: 0o600 });
    console.log(`\nWrote admins-insert.sql (${accounts.length} accounts) in the project folder.`);
    console.log('Open it, copy everything into Supabase → SQL Editor → Run, then delete the file.\n');
    console.table(accounts.map((a) => ({ name: a.name, sign_in_as: a.username ?? a.email, role: a.role, password: a.generated ? a.password : '(from CSV)' })));
  } catch (e) {
    console.error(`\n[admins] ${(e as Error).message}`);
    process.exitCode = 1;
  }
  process.exit();
}

const db = await openDatabase(config.databaseUrl, { caCert: config.databaseCaCert });
try {
  await migrate(db);
  if (cmd === 'list') {
    const rows = await db.query<Record<string, unknown>>(
      'SELECT id, name, email, username, role, active, last_login_at FROM users ORDER BY active DESC, role, name',
    );
    console.table(rows.map((r) => ({ ...r, last_login_at: r.last_login_at ? new Date(r.last_login_at as string).toISOString().slice(0, 16) : 'never' })));
    console.log(`${rows.filter((r) => r.active).length} of ${config.maxAccounts} active accounts used`);
  } else {
    const raw = cmd === 'add' ? [{ name: arg('name'), email: arg('email'), role: arg('role'), username: arg('username') ?? null }] : parseCsv(process.argv[3] ?? '');
    // Validate every row before touching the database.
    const accounts = prepare(raw as never);
    // All-or-nothing: one bad row (duplicate, over the limit) creates nobody.
    await runAs({ id: null, label: `CLI (admins ${cmd})` }, () =>
      db.tx(async (q) => {
        for (const a of accounts) await createAccount(q, a, { actor: null, ip: 'cli', userAgent: 'admins CLI' });
      }),
    );
    console.log(`\nCreated ${accounts.length} account(s). Share each temporary password privately; it must be changed at first sign-in.\n`);
    console.table(accounts.map((a) => ({ name: a.name, sign_in_as: a.username ?? a.email, role: a.role, temporary_password: a.generated ? a.password : '(from CSV)' })));
  }
} catch (e) {
  console.error(`\n[admins] ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.close();
}
