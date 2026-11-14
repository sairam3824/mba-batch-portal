import { describe, expect, it } from 'vitest';
import { addDays, dayOfWeek, isValidDate, nowTimeIST, todayIST } from '../src/lib/time.js';

describe('Asia/Kolkata time helpers', () => {
  it('rolls over to the next day at IST midnight, not UTC midnight', () => {
    expect(todayIST(new Date('2026-11-19T18:29:00Z'))).toBe('2026-11-19');
    expect(todayIST(new Date('2026-11-19T18:30:00Z'))).toBe('2026-11-20');
    expect(nowTimeIST(new Date('2026-11-20T03:30:00Z'))).toBe('09:00');
  });
  it('does calendar arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(dayOfWeek('2026-11-20')).toBe(5);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2028-02-29')).toBe(true);
  });
});
