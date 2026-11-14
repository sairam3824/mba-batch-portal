# Batch Portal

A batch-wide academic and placement information portal for an MBA batch. It has four sections: **Class Timetable**, **Important Dates**, **Placement Committee** and **Announcements**.

- **Students don't sign in.** Anyone with the link can read the published timetable, dates, placement schedule and notices.
- **Only admins sign in.** They are the only ones who can change shared information.
- **Committee members** also sign in, read-only, to see committee-only placement events and confidential notes.

Deploys to **Vercel**. Data, admin accounts and the activity log live in **Supabase** (Postgres).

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

## Deploy: Supabase + Vercel

### 1. Supabase

1. Create a project. A Mumbai (`ap-south-1`) region pairs with Vercel's `bom1` set in `vercel.json`. If you pick another region, change `regions` to match.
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

Import the repository. `vercel.json` already sets the build, the output directory, the API function and the SPA routing. Add these environment variables (Production and Preview):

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

## Local development

No setup needed. With `DATABASE_URL` empty, the server uses embedded Postgres (PGlite) in `server/data/pglite`.

```bash
npm install
npm run db:seed     # optional: demo batch relative to today
npm run dev         # API :4000, web http://localhost:5173
npm test            # integration tests on in-memory Postgres
npm run typecheck
```

Demo admin accounts (password `Password123`): `academic@`, `placement@`, `committee@batch.local`. Super admin: `admin@batch.local` / `ChangeMe!2026`.

## Layout

```
api/index.js                 Vercel function → server/dist/src/vercel.js
supabase/migrations/         Postgres schema (source of truth)
server/src
  auth/                      session cookie, role guards, permission policy
  db/                        pg (Supabase) + PGlite adapters, migrate/seed CLI
  lib/                       audit + sign-in log, Realtime notify, IST time, validation
  modules/                   classes (sync logic), dates, placement, announcements,
                             users, audit, dashboard, auth
  shared/                    constants shared with the web app (@shared alias)
server/test                  supertest integration tests
web/src                      React app (pages/, components/, lib/)
```
