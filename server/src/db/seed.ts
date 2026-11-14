import { hashPassword, type AuthUser } from '../auth/auth.js';
import { config } from '../config.js';
import type { AuditCtx } from '../lib/audit.js';
import { addDays, dayOfWeek, endOfMonth, todayIST } from '../lib/time.js';
import { createClass, createSeries, updateClass, type ClassRow } from '../modules/classes.service.js';
import type { ActivityType, Role } from '../shared/constants.js';
import { one, type DB } from './index.js';

/** Creates the first super admin from BOOTSTRAP_ADMIN_* when no accounts exist. */
export async function ensureBootstrapAdmin(db: DB) {
  const { n } = (await one<{ n: number }>(db, 'SELECT count(*)::int AS n FROM users'))!;
  if (n > 0) return;
  const { email, username, password, name } = config.bootstrapAdmin;
  if (config.databaseUrl && password === 'ChangeMe!2026') {
    throw new Error('Set BOOTSTRAP_ADMIN_PASSWORD to your own strong password before creating the first admin in Supabase');
  }
  const hash = await hashPassword(password);
  // Inside a transaction so the change_log trigger records who created the account.
  await db.tx((q) =>
    q.query(
      `INSERT INTO users (email, username, name, role, password_hash, must_change_password) VALUES ($1, $2, $3, 'super_admin', $4, $5)`,
      [email.trim().toLowerCase(), username.trim().toLowerCase(), name, hash, config.isProd || !!config.databaseUrl],
    ),
  );
  console.log(`[portal] first super admin created: ${email} (username "${username}")`);
}

const DEMO_PASSWORD = 'Password123';

/** Populates a realistic demo batch relative to today. Refuses to run on a non-empty timetable. */
export async function seedDemo(db: DB) {
  if (config.databaseUrl && process.env.ALLOW_DEMO_SEED !== '1') {
    throw new Error('Refusing to load demo data into a real database. Set ALLOW_DEMO_SEED=1 if you really mean it.');
  }
  if ((await one<{ n: number }>(db, 'SELECT count(*)::int AS n FROM classes'))!.n > 0) {
    console.log('[seed] classes already exist, skipping demo data');
    return;
  }
  const hash = await hashPassword(DEMO_PASSWORD);
  const accounts: [string, string, Role][] = [
    ['academic@batch.local', 'Priya Raman', 'academic_admin'],
    ['placement@batch.local', 'Arjun Mehta', 'placement_admin'],
    ['committee@batch.local', 'Kavya Iyer', 'committee_member'],
  ];
  for (const [email, name, role] of accounts) {
    await db.query('INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING', [email, name, role, hash]);
  }
  const asCtx = async (role: Role): Promise<AuditCtx> => {
    const u = (await one<AuthUser>(db, 'SELECT id, email, name, role FROM users WHERE role = $1 ORDER BY id LIMIT 1', [role]))!;
    return { actor: { ...u, must_change_password: false }, ip: 'seed' };
  };
  const academic = await asCtx('academic_admin');
  const placement = await asCtx('placement_admin');

  for (const c of [['G501', 'Financial Accounting', 'Prof. A. Kulkarni'], ['G503', 'Marketing Management', 'Prof. R. Bose'], ['G505', 'Statistics & Basic Econometrics', 'Prof. S. Narayanan'], ['G507', 'Organisational Behaviour', 'Prof. M. Thomas'], ['G509', 'Managerial Economics', 'Prof. D. Ghosh']]) {
    await db.query('INSERT INTO courses (course_code, course_name, default_faculty) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', c);
  }
  for (const [room, building, cap] of [['LT-1', 'Academic Block A', 120], ['LT-2', 'Academic Block A', 120], ['LT-3', 'Academic Block B', 90], ['Main Auditorium', null, 600]] as const) {
    await db.query('INSERT INTO classrooms (room, building, capacity) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [room, building, cap]);
  }
  for (const s of [['Session 1', '09:00', '10:15'], ['Session 2', '10:30', '11:45'], ['Session 3', '12:00', '13:15'], ['Session 4', '14:15', '15:30'], ['Session 5', '15:45', '17:00']]) {
    await db.query('INSERT INTO session_slots (label, start_time, end_time) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', s);
  }

  const today = todayIST();
  const monday = addDays(today, -((dayOfWeek(today) + 6) % 7));
  const end = addDays(monday, 7 * 8 - 1);

  const courses = [
    { code: 'G505', name: 'Statistics & Basic Econometrics', faculty: 'Prof. S. Narayanan', venue: 'LT-1', days: [1, 3], start: '09:00', end: '09:50' },
    { code: 'G501', name: 'Financial Accounting', faculty: 'Prof. A. Kulkarni', venue: 'LT-1', days: [1, 4], start: '10:00', end: '11:15' },
    { code: 'G503', name: 'Marketing Management', faculty: 'Prof. R. Bose', venue: 'LT-2', days: [2, 4], start: '11:30', end: '12:45' },
    { code: 'G507', name: 'Organisational Behaviour', faculty: 'Prof. M. Thomas', venue: 'LT-2', days: [2, 5], start: '14:00', end: '15:15' },
    { code: 'G509', name: 'Managerial Economics', faculty: 'Prof. D. Ghosh', venue: 'LT-3', days: [3, 5], start: '15:30', end: '16:45' },
  ];
  for (const c of courses) {
    await createSeries(
      db,
      {
        course_code: c.code,
        course_name: c.name,
        faculty: c.faculty,
        venue: c.venue,
        start_time: c.start,
        end_time: c.end,
        class_type: 'lecture',
        topic: null,
        notes: null,
        activity_type: null,
        activity_description: null,
        days_of_week: c.days,
        start_date: monday,
        end_date: end,
        skip_dates: [],
      },
      academic,
    );
  }

  // Attach activities through the real update path so Important Dates sync.
  const attach = async (code: string, nth: number, activity: ActivityType, description: string) => {
    const row = await one<ClassRow>(db, 'SELECT * FROM classes WHERE course_code = $1 AND date >= $2 ORDER BY date LIMIT 1 OFFSET $3', [code, today, nth]);
    if (!row) return;
    const { course_name, course_code, faculty, date, start_time, end_time, venue, class_type, topic, notes } = row;
    await updateClass(
      db,
      row.id,
      { course_name, course_code, faculty, date, start_time, end_time, venue, class_type, topic, notes, activity_type: activity, activity_description: description, scope: 'single' },
      academic,
    );
  };
  await attach('G505', 1, 'quiz', 'Quiz on Hypothesis Testing. Closed book; bring a scientific calculator.');
  await attach('G501', 2, 'assignment', 'Submit the ratio-analysis assignment (Tata Motors FY24) on the LMS before class.');
  await attach('G503', 1, 'case_study', 'Discussion of "Hindustan Unilever: Project Shakti". Read the case and prepare the assignment questions.');
  await attach('G507', 3, 'presentation', 'Group presentations on organisational culture. 8 minutes per group + 2 minutes Q&A.');
  await attach('G509', 2, 'group_discussion', 'GD on the impact of GST rationalisation on FMCG pricing.');

  await createClass(
    db,
    {
      course_code: 'G599',
      course_name: 'Leadership Lecture Series',
      faculty: 'Ms. Ananya Rao (CEO, guest)',
      venue: 'Main Auditorium',
      date: addDays(today, 5),
      start_time: '17:00',
      end_time: '18:30',
      class_type: 'guest_session',
      topic: 'Leading through uncertainty',
      notes: 'Attendance mandatory. Formal attire.',
      activity_type: 'guest_lecture',
      activity_description: 'Leading through uncertainty: lessons from scaling a consumer brand.',
    },
    academic,
  );

  const dates = [
    ['Term I Mid-term Examinations', 'examination', addDays(today, 21), addDays(today, 25), null, null, 'Detailed seat plan will be shared a week before.'],
    ['Elective Bidding Registration Closes', 'registration', addDays(today, 9), null, '23:59', null, 'Submit elective bids on the student portal.'],
    ['Business Simulation Opens', 'simulation_open', addDays(today, 4), null, '10:00', 'G503', 'Markstrat simulation round 1 opens.'],
    ['Business Simulation Closes', 'simulation_close', addDays(today, 11), null, '18:00', 'G503', 'Final decisions must be submitted.'],
    ['Academic Holiday', 'holiday', addDays(today, 14), null, null, null, 'No classes scheduled.'],
  ];
  for (const [title, category, date, endDate, start, course, description] of dates) {
    await db.query(
      `INSERT INTO important_dates (title, category, date, end_date, start_time, course_code, course_name, description, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
      [title, category, date, endDate, start, course, course ? 'Marketing Management' : null, description, academic.actor!.id],
    );
  }

  const events = [
    ['Pre-placement Talk: Consulting', 'company_session', 'Northwind Advisory', addDays(today, 2), '18:00', '19:30', 'Main Auditorium', 'PPT for the summer internship process. Business formals.', 'Recruiter expects 120+ attendees; arrange overflow seating.', 'batch'],
    ['CV Review Clinic', 'guidance_session', null, addDays(today, 3), '16:00', '17:30', 'Seminar Hall 2', 'One-on-one CV feedback from senior batch mentors.', null, 'batch'],
    ['Final CV Submission Deadline', 'deadline', null, addDays(today, 8), '23:59', null, null, 'Upload the final one-page CV to the placement portal.', null, 'batch'],
    ['Committee Weekly Sync', 'committee_meeting', null, addDays(today, 1), '21:00', '22:00', 'PlaceCom Room', 'Weekly coordination meeting.', 'Agenda: recruiter slotting, Day-0 shortlist.', 'committee'],
    ['Recruiter Call: FMCG Major', 'recruiter_meeting', 'Confidential', addDays(today, 4), '11:00', '11:30', 'Online', 'Process discussion for summer roles.', 'Expected offers: 6. Do not disclose.', 'committee'],
  ];
  // A company that has only committed to "the first week of next month".
  const nextMonth = addDays(endOfMonth(today), 1);
  await db.query(
    `INSERT INTO placement_events (title, event_type, company, date_precision, date, end_date, description, visibility, created_by, updated_by)
     VALUES ('Pre-placement Talk: Product', 'company_session', 'Lumen Labs', 'week', $1, $2, 'Exact date to be confirmed by the company.', 'batch', $3, $3)`,
    [nextMonth, addDays(nextMonth, 6), placement.actor!.id],
  );
  for (const e of events) {
    await db.query(
      `INSERT INTO placement_events (title, event_type, company, date, start_time, end_time, venue, description, confidential_notes, visibility, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [...e, placement.actor!.id],
    );
  }

  const anns: [string, string, string, string, boolean, AuditCtx][] = [
    ['Welcome to the Batch Portal', 'Timetable changes, academic dates and placement schedules are published here and update live. Bookmark this page.', 'general', 'batch', true, academic],
    ['Quiz pattern for G505', 'The upcoming Statistics quiz will have 15 MCQs and 2 short numericals. Duration: 30 minutes.', 'academic', 'batch', false, academic],
    ['Summer placement process kicks off', 'Pre-placement talks start this week. Keep an eye on the Placement tab for the schedule.', 'placement', 'batch', false, placement],
    ['Committee: slotting guidelines', 'Draft slotting guidelines are in the shared drive. Review before Friday.', 'placement', 'committee', false, placement],
  ];
  for (const [title, body, category, audience, pinned, by] of anns) {
    await db.query(
      `INSERT INTO announcements (title, body, category, audience, pinned, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [title, body, category, audience, pinned, by.actor!.id],
    );
  }

  console.log(`[seed] demo data loaded. Admin demo accounts (password "${DEMO_PASSWORD}"):`);
  for (const [email, , role] of accounts) console.log(`  ${email.padEnd(24)} ${role}`);
}
