const TIME_ZONE = 'Africa/Cairo';

function cairoParts(date: Date): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

export function cairoLocalToUtc(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return new Date(Number.NaN);
  const [, yearValue, monthValue, dayValue, hourValue, minuteValue] = match;
  const year = Number(yearValue); const month = Number(monthValue); const day = Number(dayValue);
  const hour = Number(hourValue); const minute = Number(minuteValue);
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let guess = desired;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = cairoParts(new Date(guess));
    const observed = Date.UTC(parts['year']!, parts['month']! - 1, parts['day']!, parts['hour']!, parts['minute']!, parts['second']!);
    guess += desired - observed;
  }
  const result = new Date(guess);
  const resolved = cairoParts(result);
  if (resolved['year'] !== year || resolved['month'] !== month || resolved['day'] !== day ||
    resolved['hour'] !== hour || resolved['minute'] !== minute) return new Date(Number.NaN);
  return result;
}

export function toCairoLocalInput(value: string): string {
  const parts = cairoParts(new Date(value));
  return `${parts['year']}-${String(parts['month']).padStart(2, '0')}-${String(parts['day']).padStart(2, '0')}T${String(parts['hour']).padStart(2, '0')}:${String(parts['minute']).padStart(2, '0')}`;
}

export function formatCairoDate(value: string): string {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
