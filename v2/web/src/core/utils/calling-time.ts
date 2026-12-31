import {
  DEFAULT_CALL_WINDOW,
  formatMinutesArabic12,
  time24ToMinutes,
  type CallWindowConfig,
} from './call-window-config.ts';
import { company } from './company.ts';
import { COUNTRIES, countryOfPhone, findCountry, internationalPhone, phoneDigits } from './countries.ts';

export type CallWindowStatus = 'allowed' | 'warning' | 'forbidden';

export interface CallingTimeInfo {
  timezone: string;
  /** Now, at the customer's place. */
  localTime: string;
  /** Now, where the company works. */
  companyTime: string;
  offsetText: string;
  /** Minutes since midnight at the customer's place. */
  totalMinutes: number;
  isCallingAllowed: boolean;
  status: CallWindowStatus;
  title: string;
  countdown: string;
  windowStart: string;
  windowEnd: string;
  windowStartMinutes: number;
  windowEndMinutes: number;
  nextWindowStart: Date;
}

export function getFriendlyTimezoneName(timezone: string): string {
  const name = COUNTRIES.find((country) => country.timezone === timezone)?.name;
  return name ? `توقيت ${name}` : timezone;
}

/**
 * Where the customer most likely is: the country of the number, or else the one on file.
 * A country with several time zones is taken by the one of its capital or of most people.
 */
export function resolveCustomerTimezone(phone?: string | null, country?: string | null): string {
  const { country: home, timezone } = company();
  const onFile = findCountry(country);
  const ofPhone = phoneDigits(phone) ? countryOfPhone(internationalPhone(phone!, home)) : undefined;
  // Several countries can share a calling code; the one on file then says which.
  const place = ofPhone && ofPhone.dial !== onFile?.dial ? ofPhone : onFile;
  return !place || place.code === home ? timezone : place.timezone;
}

function getTimezoneParts(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = parseInt(p.value, 10);
    }
  }
  return {
    year: map.year || date.getUTCFullYear(),
    month: map.month || date.getUTCMonth() + 1,
    day: map.day || date.getUTCDate(),
    hour: (map.hour || 0) % 24,
    minute: map.minute || 0,
    second: map.second || 0,
  };
}

function getUtcOffsetMinutes(date: Date, timezone: string): number {
  const p = getTimezoneParts(date, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - date.getTime()) / 60_000);
}

/**
 * Formats time in unified Arabic 12-hour format with Latin digits ("5:58 ص", "12:58 م").
 */
export function formatArabicTime12(date: Date, timezone: string): string {
  try {
    const p = getTimezoneParts(date, timezone);
    const period = p.hour >= 12 ? 'م' : 'ص';
    const h12 = p.hour % 12 || 12;
    return `${h12}:${String(p.minute).padStart(2, '0')} ${period}`;
  } catch {
    return '—';
  }
}

/** How far a place is from the time of the company. */
export function offsetFromCompany(timezone: string, now: Date = new Date()): string {
  const minutes = getUtcOffsetMinutes(now, timezone) - getUtcOffsetMinutes(now, company().timezone);
  if (minutes === 0) return 'نفس توقيت الشركة';
  return `${minutes > 0 ? 'يسبق' : 'يتأخر عن'} توقيت الشركة بمقدار ${formatCountdownArabic(Math.abs(minutes))}`;
}

export function formatCountdownArabic(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} د`;
  if (m === 0) return `${h} س`;
  return `${h} س و${m} د`;
}

/**
 * Computes exact Date (UTC) for the next occurrence of targetMinutes in the given IANA timezone.
 */
function computeNextTargetUtc(
  timezone: string,
  targetMinutes: number,
  now: Date,
  addDays: number,
): Date {
  const p = getTimezoneParts(now, timezone);
  const targetH = Math.floor(targetMinutes / 60);
  const targetM = targetMinutes % 60;
  // Approximate UTC then adjust by timezone offset at that instant (handles DST transitions)
  const roughUtc = new Date(
    Date.UTC(p.year, p.month - 1, p.day + addDays, targetH, targetM, 0),
  );
  const offsetAtRough = getUtcOffsetMinutes(roughUtc, timezone);
  const corrected = new Date(roughUtc.getTime() - offsetAtRough * 60_000);
  const offsetAtCorrected = getUtcOffsetMinutes(corrected, timezone);
  if (offsetAtCorrected !== offsetAtRough) {
    return new Date(roughUtc.getTime() - offsetAtCorrected * 60_000);
  }
  return corrected;
}

/**
 * Formats a Date or ISO timestamp as `YYYY-MM-DDTHH:mm` in the target IANA timezone.
 */
export function formatDateTimeInputInTimezone(
  raw: Date | string | null | undefined,
  timezone: string,
): string {
  if (!raw) return '';
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const p = getTimezoneParts(d, timezone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * Interprets a `YYYY-MM-DDTHH:mm` string in the given IANA timezone and returns the exact UTC Date.
 */
export function zonedDateTimeToUtcDate(
  dateTimeInput: string | null | undefined,
  timezone: string,
): Date | null {
  if (!dateTimeInput) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(dateTimeInput.trim());
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const minute = parseInt(match[5], 10);

  const roughUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  if (Number.isNaN(roughUtc.getTime())) return null;

  const offsetAtRough = getUtcOffsetMinutes(roughUtc, timezone);
  const corrected = new Date(roughUtc.getTime() - offsetAtRough * 60_000);
  const offsetAtCorrected = getUtcOffsetMinutes(corrected, timezone);
  if (offsetAtCorrected !== offsetAtRough) {
    return new Date(roughUtc.getTime() - offsetAtCorrected * 60_000);
  }
  return corrected;
}

/**
 * Formats a Date in a target IANA timezone as Arabic weekday/date + 12-hour time with Latin digits.
 */
export function formatArabicDateTimeInTimezone(date: Date, timezone: string): string {
  const datePart = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: timezone,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(date);
  return `${datePart} · ${formatArabicTime12(date, timezone)}`;
}

/** Whether a customer can be called now, by the hours set for calls. */
export function getCallingStatus(
  timezone: string,
  now: Date = new Date(),
  callWindow: CallWindowConfig = DEFAULT_CALL_WINDOW,
): CallingTimeInfo {
  const { hour, minute } = getTimezoneParts(now, timezone);
  const totalMinutes = hour * 60 + minute;
  const start = time24ToMinutes(callWindow.startTime);
  const end = time24ToMinutes(callWindow.endTime);
  const isInside =
    end <= start ? totalMinutes >= start || totalMinutes < end : totalMinutes >= start && totalMinutes < end;
  const untilStart = (start - totalMinutes + 1440) % 1440;
  const untilEnd = (end - totalMinutes + 1440) % 1440;
  const info = {
    timezone,
    localTime: formatArabicTime12(now, timezone),
    companyTime: formatArabicTime12(now, company().timezone),
    offsetText: offsetFromCompany(timezone, now),
    totalMinutes,
    isCallingAllowed: isInside,
    windowStart: formatMinutesArabic12(start),
    windowEnd: formatMinutesArabic12(end),
    windowStartMinutes: start,
    windowEndMinutes: end,
    nextWindowStart: computeNextTargetUtc(timezone, start, now, totalMinutes < start ? 0 : 1),
  };
  if (isInside) {
    const closes = `يُغلق الاتصال بعد ${formatCountdownArabic(untilEnd)}`;
    return untilEnd > 60
      ? { ...info, status: 'allowed', title: 'مناسب للاتصال الآن', countdown: `${closes} (${info.windowEnd})` }
      : { ...info, status: 'warning', title: closes, countdown: `ينتهي وقت الاتصال الساعة ${info.windowEnd}` };
  }
  const opens = `يُفتح الاتصال بعد ${formatCountdownArabic(untilStart)}`;
  return untilStart > 60
    ? { ...info, status: 'forbidden', title: 'غير مناسب للاتصال الآن', countdown: `${opens} (${info.windowStart})` }
    : { ...info, status: 'warning', title: opens, countdown: `يبدأ وقت الاتصال الساعة ${info.windowStart}` };
}
