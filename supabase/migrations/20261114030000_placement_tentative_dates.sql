-- Placement sessions whose exact date isn't known yet ("first week of December").
--   exact : date is the day; end_date is NULL
--   week  : date..end_date is the 7-day window
--   month : date..end_date is the calendar month
ALTER TABLE placement_events ADD COLUMN IF NOT EXISTS date_precision text NOT NULL DEFAULT 'exact';
ALTER TABLE placement_events ADD COLUMN IF NOT EXISTS end_date text;
ALTER TABLE placement_events DROP CONSTRAINT IF EXISTS placement_events_date_precision_check;
ALTER TABLE placement_events ADD CONSTRAINT placement_events_date_precision_check CHECK (
  (date_precision = 'exact' AND end_date IS NULL)
  OR (date_precision IN ('week', 'month') AND end_date ~ '^\d{4}-\d{2}-\d{2}$' AND end_date >= date)
);
CREATE INDEX IF NOT EXISTS placement_events_range_idx ON placement_events (date, end_date);
