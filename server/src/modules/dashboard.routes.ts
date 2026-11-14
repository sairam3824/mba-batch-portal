import { Router } from 'express';
import type { DB } from '../db/index.js';
import { can } from '../auth/auth.js';
import { ah } from '../lib/http.js';
import { addDays, nowTimeIST, todayIST } from '../lib/time.js';
import { redactPlacement, type PlacementRow } from './placement.routes.js';

/**
 * One round-trip payload answering the four questions a student opens the
 * portal with: today's classes, upcoming class activities, approaching
 * important dates and placement activities. Public; committee content only
 * for signed-in committee viewers.
 */
export function dashboardRouter(db: DB) {
  const r = Router();

  r.get(
    '/',
    ah(async (req, res) => {
      const today = todayIST();
      const now = nowTimeIST();
      const committee = can.viewCommittee(req.user);
      const [todayClasses, upcomingClasses, activities, importantDates, placement, announcements] = await Promise.all([
        db.query(`SELECT * FROM classes WHERE date = $1 ORDER BY start_time, course_code`, [today]),
        db.query(`SELECT * FROM classes WHERE date > $1 AND date <= $2 AND status <> 'cancelled' ORDER BY date, start_time LIMIT 40`, [today, addDays(today, 3)]),
        db.query(
          `SELECT * FROM classes WHERE activity_type IS NOT NULL AND date >= $1 AND date <= $2 AND NOT (date = $1 AND end_time <= $3)
           ORDER BY date, start_time LIMIT 30`,
          [today, addDays(today, 14), now],
        ),
        db.query(
          `SELECT * FROM important_dates WHERE coalesce(end_date, date) >= $1 AND date <= $2 AND status = 'active'
           ORDER BY date, coalesce(start_time, '00:00') LIMIT 12`,
          [today, addDays(today, 30)],
        ),
        db.query<PlacementRow>(
          `SELECT * FROM placement_events WHERE coalesce(end_date, date) >= $1 AND date <= $2 AND status <> 'cancelled' AND ($3 OR visibility = 'batch')
           ORDER BY date, coalesce(start_time, '00:00') LIMIT 8`,
          [today, addDays(today, 21), committee],
        ),
        db.query(
          `SELECT a.*, u.name AS author_name FROM announcements a LEFT JOIN users u ON u.id = a.created_by
           WHERE ($1 OR a.audience = 'batch') ORDER BY a.pinned DESC, a.created_at DESC LIMIT 5`,
          [committee],
        ),
      ]);
      res.json({
        today,
        now,
        today_classes: todayClasses,
        upcoming_classes: upcomingClasses,
        activities,
        important_dates: importantDates,
        placement: placement.map((p) => redactPlacement(p, req.user)).filter(Boolean),
        announcements,
      });
    }),
  );

  return r;
}
