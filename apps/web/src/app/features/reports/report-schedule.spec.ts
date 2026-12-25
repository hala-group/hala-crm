import { describe, expect, it } from 'vitest';
import { lastDays, scheduleLabel } from './report-schedule';

const week = (enabled: number[], end: Record<number, string> = {}) => Array.from({ length: 7 }, (_, day) =>
  ({ day, enabled: enabled.includes(day), start: '09:00', end: end[day] ?? '17:00' }));

describe('scheduleLabel', () => {
  it('joins neighbouring days with the same hours', () => {
    expect(scheduleLabel(week([0, 1, 2, 3, 4]))).toBe('الأحد – الخميس 09:00–17:00');
  });
  it('separates gaps and different hours', () => {
    expect(scheduleLabel(week([0, 1, 3, 4], { 4: '13:00' }))).toBe('الأحد – الإثنين 09:00–17:00، الأربعاء 09:00–17:00، الخميس 09:00–13:00');
  });
  it('explains an empty week', () => { expect(scheduleLabel(week([]))).toBe('لا توجد أيام عمل'); });
});

describe('lastDays', () => {
  it('counts today and crosses months', () => {
    expect(lastDays(7, new Date('2026-03-03T12:00:00Z'))).toEqual({ fromDate: '2026-02-25', toDate: '2026-03-03' });
  });
  it('uses the Cairo date', () => {
    expect(lastDays(1, new Date('2026-12-24T22:30:00Z'))).toEqual({ fromDate: '2026-12-25', toDate: '2026-12-25' });
  });
});
