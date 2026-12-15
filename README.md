# MBA Batch Portal

[![CI](https://github.com/sairam3824/mba-batch-portal/actions/workflows/ci.yml/badge.svg)](https://github.com/sairam3824/mba-batch-portal/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

One place for an MBA batch to see its **class timetable**, **important dates**, **placement schedule** and **announcements**.

Students open a link and read; nobody in the batch needs an account. A small group of admins (at most 10 accounts) signs in to keep the information current, and every change they make is logged.

Built with React, Express and PostgreSQL. It runs on **Vercel** with **Supabase** as the database, or entirely on your laptop with an embedded Postgres and no setup.

## Contents

- [How it works](#how-it-works)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Quick start (local)](#quick-start-local)
- [Deploy: Supabase + Vercel](#deploy-supabase--vercel)
- [Scripts](#scripts)
- [Project layout](#project-layout)
- [Security notes](#security-notes)
- [Contributing](#contributing)
- [License](#license)

## How it works

- **Students don't sign in.** Anyone with the link can read the published timetable, dates, placement schedule and notices.
- **Only admins sign in.** They are the only ones who can change shared information.
- **Committee members** also sign in, read-only, to see committee-only placement events and confidential notes.
- Times and dates are in **Asia/Kolkata (IST)**.

## Features

| Area | What it does |
|---|---|
| Timetable | Week grid on desktop, day strip on mobile. Admins can add, edit, reschedule (the original slot is shown), cancel or restore, and remove classes. They can also create weekly recurring series with skip dates, edit "this and later" in a series, or remove a series from a date onward. The app warns about overlapping classes. |
| Activity highlighting | Quiz, Assignment, Case Study, Presentation, Group Discussion, Project Evaluation, Guest Lecture, Workshop and Other each get their own colour and an upper-case badge on the card. Regular classes stay neutral. |
| Auto-sync to Important Dates | A class with an activity creates exactly one linked Important Date (enforced by `UNIQUE(class_id)`). Rescheduling or editing the class moves the date. Cancelling the class marks it cancelled. Removing the activity or deleting the class removes it. Linked entries can only be changed through the class. |
| Important Dates | Calendar, timeline and list views. Filters for category, course, date range and text. Standalone and multi-day events are supported. |
| Placement | Kept separate from academics. New events are **committee-only by default** and must be published explicitly. Confidential notes are removed on the server for anyone outside the committee. |
| Live updates | After every change the API sends a Supabase Realtime broadcast (topic names only). Open pages refetch within a second. Without Supabase configured, pages poll every 45 s. |
| Activity log (Supabase) | Every admin change is stored with before/after values, the actor, IP and browser. **Every sign-in, failed attempt, block, sign-out and password change** is stored too. Super admins see the full sign-in log, and each admin sees their own recent sign-ins under *Account*. |
| Timetable setup | Academic admins keep master lists of **courses** (ID, name, default faculty), **classrooms** (room, building, capacity) and **sessions** (name, start, end), entered one at a time or pasted from a spreadsheet. The class form offers them as pickers. Each class can also have an optional **topic / description**. |
| Admin accounts | Stored in the Supabase `users` table with **bcrypt-hashed passwords**; plain-text passwords are never stored. Admins sign in with an **email or username**. At most **10 active accounts** (`MAX_ACCOUNTS`), enforced on the server. |
| Change logging (Supabase) | Two append-only logs that can't be edited or deleted. **`audit_log`** holds every action taken through the portal (who, IP, browser, before/after) plus every sign-in event. **`change_log`** is written by Postgres triggers on every table, so it captures *every* insert, update and delete, including edits made directly in the Supabase Table Editor, which are flagged as "outside portal". Password hashes are never copied into either log. |
| Login protection | bcrypt passwords and a 12 h httpOnly session cookie. After 8 failed attempts in 15 min (per account or IP), sign-in is blocked. The check reads the stored log, so it works across serverless instances. |

### Roles

| Role | Can do |
|---|---|
| *(no account)* | Read all published batch information |
| Committee Member | The above, plus committee-only placement events, confidential notes and committee notices |
| Academic Admin | Timetable, class activities, important dates, academic announcements |
| Placement Admin | Placement events and placement announcements, plus committee-only content |
| Super Admin | Everything, including admin accounts and the sign-in log |

## Tech stack

| Layer | Choice |
|---|---|
| Web app | React 18, React Router, TanStack Query, Vite, TypeScript |
| API | Node.js 20+, Express 4, Zod validation, JWT session cookie, bcrypt |
| Database | PostgreSQL: Supabase in production, [PGlite](https://pglite.dev) (embedded) for local development and tests |
| Live updates | Supabase Realtime broadcast, with polling as a fallback |
| Hosting | Vercel (static SPA + one serverless function) |
| Tests | Vitest + Supertest against an in-memory Postgres |

## Quick start (local)

Requires Node.js 20 or newer. No database or `.env` is needed: with `DATABASE_URL` empty the server uses embedded Postgres (PGlite) stored in `server/data/pglite`.

```bash
git clone https://github.com/sairam3824/mba-batch-portal.git
cd mba-batch-portal
npm install
npm run db:seed     # optional: a demo batch, dated relative to today
npm run dev         # API on :4000, web app on http://localhost:5173
```

Open http://localhost:5173 to browse as a student, or http://localhost:5173/admin to sign in.

Demo accounts created by `db:seed`:

| Account | Password |
|---|---|
| `admin@batch.local` (super admin) | `ChangeMe!2026` |
| `academic@batch.local`, `placement@batch.local`, `committee@batch.local` | `Password123` |

These are for local use only. `db:seed` refuses to run against Supabase unless `ALLOW_DEMO_SEED=1` is set.

## Deploy: Supabase + Vercel

### 1. Supabase

1. Create a project. Set Vercel's `regions` in `vercel.json` to the one nearest your Supabase region (currently `syd1`, for ap-southeast-2 Sydney).
2. **Realtime:** Project Settings → Realtime → make sure *public* channels are allowed (the default). Change notifications contain no data.
3. **Create the schema**, either way:
   - **SQL Editor:** open `supabase/setup.sql`, paste all of it into Supabase → SQL Editor and click Run. It is safe to run again. The file is generated from `supabase/migrations/` by `npm run db:bundle`.
   - **Terminal:** run `npm run db:migrate` with `DATABASE_URL` set (step 4). This also creates the first super admin.

   Either way, Row Level Security is enabled with no policies, so Supabase's public REST API can read nothing.
4. Collect these values:
   - **Connection string:** Project Settings → Database → *Transaction pooler* URI (port `6543`). This is `DATABASE_URL`.
   - **Project URL, publishable key and secret key:** Project Settings → API Keys.

### 2. Create the first super admin

```bash
cp .env.example .env      # fill in DATABASE_URL and BOOTSTRAP_ADMIN_* (use a strong password)
npm install
npm run db:status         # checks the connection, migrations and RLS
npm run db:migrate        # applies migrations and creates the super admin if none exists
```

`npm run db:seed` (demo data) refuses to run against Supabase unless `ALLOW_DEMO_SEED=1` is set, so real data stays clean.

That account must choose a new password at first sign-in.

**Adding your admins (max 10 accounts).** Either use **Users → Add account** in the portal, or import them all at once:

```bash
cp admins.example.csv admins.csv     # name,email,role,username — edit with your real admins
npm run admins -- import admins.csv  # all-or-nothing; prints a temporary password for each
npm run admins -- list               # who has access, last sign-in, slots used
```

**No `DATABASE_URL` yet?** `npm run admins -- sql admins.csv` writes `admins-insert.sql` containing only bcrypt hashes. Paste it into the SQL Editor and run it, then delete the file. Leave the `password` column empty to get generated temporary passwords, which are printed once in your terminal.

Roles: `super_admin`, `academic_admin`, `placement_admin`, `committee_member`. Send each temporary password privately; it must be changed at first sign-in. `admins.csv` is git-ignored.

### 3. Vercel

Import the repository into Vercel. `vercel.json` already sets the build, the output directory, the API function and the SPA routing. Add these environment variables (Production and Preview):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase transaction-pooler URI |
| `JWT_SECRET` | `openssl rand -hex 48` |
| `SUPABASE_URL` | `https://<project>.supabase.co` |
| `SUPABASE_SECRET_KEY` | secret key `sb_secret_…` (server only) |
| `VITE_SUPABASE_URL` | same project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | publishable key `sb_publishable_…` (browser, used only for Realtime) |

Deploy. Students use the site root, and admins sign in at **`/admin`**.

Future schema changes go in a new file in `supabase/migrations/`. Run `npm run db:migrate` (with `DATABASE_URL`) before deploying code that depends on it.

## Scripts

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | API (port 4000) and web app (port 5173) with reload |
| `npm run build` | Builds the web app to `web/dist` and the server to `server/dist` |
| `npm start` | Runs the built server, which also serves `web/dist` when self-hosted |
| `npm test` | Integration tests on in-memory Postgres |
| `npm run typecheck` | TypeScript checks for server and web |
| `npm run db:migrate` | Applies `supabase/migrations/` and creates the first super admin if none exists |
| `npm run db:status` | Checks the connection, applied migrations and Row Level Security |
| `npm run db:seed` | Loads demo data (local only, unless `ALLOW_DEMO_SEED=1`) |
| `npm run db:bundle` | Regenerates `supabase/setup.sql` from the migrations |
| `npm run admins -- <list\|add\|import\|sql>` | Lists admins, adds one, imports them from a CSV, or writes SQL for the Supabase SQL Editor |

## Project layout

```
api/index.js                 Vercel function → server/dist/src/vercel.js
supabase/migrations/         Postgres schema (source of truth)
supabase/setup.sql           All migrations in one file, for the Supabase SQL Editor
server/src
  auth/                      session cookie, role guards, permission policy
  db/                        pg (Supabase) + PGlite adapters, migrate/seed/admins CLI
  lib/                       audit + sign-in log, Realtime notify, IST time, validation
  modules/                   classes (sync logic), dates, placement, announcements,
                             users, setup lists, audit, dashboard, auth
  shared/                    constants shared with the web app (@shared alias)
server/test                  Supertest integration tests
web/src                      React app (pages/, components/, lib/)
```

## Security notes

- Passwords are stored only as bcrypt hashes. New and reset accounts must choose a new password at first sign-in.
- Sessions are httpOnly, `SameSite=Lax` cookies. Every write also requires a JSON body and an `X-Requested-With` header, so cross-site forms can't make changes.
- Deactivating an account, resetting its password or changing its own password signs out its other sessions immediately.
- Every table has Row Level Security enabled with no policies, so Supabase's public REST API exposes nothing. All reads go through the permission-checked API.
- `audit_log` and `change_log` are append-only; the database rejects updates and deletes on them.
- Never commit `.env`, `admins.csv` or `admins-insert.sql`; all three are git-ignored.

If you find a security problem, please report it privately to the maintainer instead of opening a public issue.

## Contributing

Issues and pull requests are welcome.

1. Fork the repository and create a branch.
2. Make your change. Put schema changes in a new file in `supabase/migrations/`, then run `npm run db:bundle`.
3. Run `npm run typecheck && npm test` before opening a pull request. CI runs the same checks plus the build.

## License

[MIT](LICENSE) © 2026 Maruri Sai Rama Linga Reddy
