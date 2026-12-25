import { type ReportSettingsView } from '@hala/shared';
import { toCairoLocalInput } from '../follow-ups/follow-up-time';

export const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** The last given number of days in Cairo, today included. */
export function lastDays(days: number, now = new Date()): { fromDate: string; toDate: string } {
  const toDate = toCairoLocalInput(now.toISOString()).slice(0, 10);
  const start = new Date(`${toDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { fromDate: start.toISOString().slice(0, 10), toDate };
}

/** Joins neighbouring days that share the same hours, for example "الأحد – الخميس 09:00–17:00". */
export function scheduleLabel(hours: ReportSettingsView['weeklyHours']): string {
  const groups: { first: number; last: number; time: string }[] = [];
  for (const { day, start, end } of hours.filter(item => item.enabled).sort((a, b) => a.day - b.day)) {
    const time = `${start}–${end}`;
    const previous = groups.at(-1);
    if (previous && previous.last === day - 1 && previous.time === time) previous.last = day;
    else groups.push({ first: day, last: day, time });
  }
  if (!groups.length) return 'لا توجد أيام عمل';
  return groups.map(({ first, last, time }) => `${DAY_NAMES[first]}${last > first ? ` – ${DAY_NAMES[last]}` : ''} ${time}`).join('، ');
}
