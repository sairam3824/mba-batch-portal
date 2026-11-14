import { TIMEZONE } from '@shared/constants';

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const todayIST = () => dateFmt.format(new Date());
export const nowTimeIST = () => timeFmt.format(new Date());

const parse = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(d: string, n: number) {
  const dt = parse(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return iso(dt);
}
export const dayOfWeek = (d: string) => parse(d).getUTCDay();
export const daysBetween = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000);
/** Monday of the week containing d. */
export const startOfWeek = (d: string) => addDays(d, -((dayOfWeek(d) + 6) % 7));
export const startOfMonth = (d: string) => `${d.slice(0, 7)}-01`;
export function endOfMonth(d: string) {
  const dt = parse(startOfMonth(d));
  dt.setUTCMonth(dt.getUTCMonth() + 1);
  dt.setUTCDate(0);
  return iso(dt);
}
export function addMonths(d: string, n: number) {
  const dt = parse(startOfMonth(d));
  dt.setUTCMonth(dt.getUTCMonth() + n);
  return iso(dt);
}

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...o });
const fWeekdayShort = fmt({ weekday: 'short' });
const fDayMonth = fmt({ day: 'numeric', month: 'short' });
const fFull = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
const fLong = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fMonth = fmt({ month: 'long', year: 'numeric' });

export const weekdayShort = (d: string) => fWeekdayShort.format(parse(d));
export const dayMonth = (d: string) => fDayMonth.format(parse(d));
export const fullDate = (d: string) => fFull.format(parse(d));
export const longDate = (d: string) => fLong.format(parse(d));
export const monthLabel = (d: string) => fMonth.format(parse(d));
export const dayNum = (d: string) => parse(d).getUTCDate();

export function timeRange(start?: string | null, end?: string | null) {
  if (!start) return 'All day';
  return end ? `${start}–${end}` : start;
}

/** "Today", "Tomorrow", "In 5 days", "Yesterday" relative to IST today. */
export function relativeDay(d: string, today = todayIST()) {
  const n = daysBetween(today, d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return `In ${n} days`;
  if (n >= 7) return n < 14 ? `In ${n} days` : `In ${Math.floor(n / 7)} weeks`;
  return `${-n} days ago`;
}

export function formatTimestamp(isoTs: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: TIMEZONE,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(isoTs));
}

/** Human label for a placement event's date, including tentative week / month windows. */
export function placementWhen(e: { date: string; end_date: string | null; date_precision: 'exact' | 'week' | 'month' }) {
  if (e.date_precision === 'month') return `${monthLabel(e.date)} (date to be confirmed)`;
  if (e.date_precision === 'week' && e.end_date) {
    const sameMonth = e.date.slice(0, 7) === e.end_date.slice(0, 7);
    const range = sameMonth ? `${dayNum(e.date)}–${dayMonth(e.end_date)}` : `${dayMonth(e.date)} – ${dayMonth(e.end_date)}`;
    return `Week of ${range} (date to be confirmed)`;
  }
  return longDate(e.date);
}
