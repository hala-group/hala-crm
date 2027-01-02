import { company } from './company.ts';
import { countryOfPhone, internationalPhone, phoneDigits } from './countries.ts';
import { isHiddenNumber } from './whatsapp.ts';

/** An amount in the currency of the company, or of the record it belongs to. */
export function formatMoney(
  value: number | string | null | undefined,
  compact = true,
  currency = company().currency,
): string {
  const number = Number(value ?? 0);
  const digits = compact ? 0 : 2;
  const text = (Number.isNaN(number) ? 0 : number).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return currency ? `${text} ${currency}` : text;
}

function groupNationalDigits(rest: string): string {
  if (rest.length === 10) return `${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`;
  if (rest.length === 9) return `${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}`;
  if (rest.length === 8) return `${rest.slice(0, 4)} ${rest.slice(4)}`;
  return rest.replace(/(\d{3})(?=\d{2,})/g, '$1 ').trim();
}

export function formatPhoneNumber(value: string | null | undefined): string {
  if (!value) return '—';
  if (isHiddenNumber(value)) return 'رقم مخفي';
  const phone = internationalPhone(value, company().country);
  const country = countryOfPhone(phone);
  if (!country) return value;
  const national = phone.slice(1 + country.dial.length);
  if (country.dial === '1' && national.length === 10)
    return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  return `+${country.dial} ${groupNationalDigits(national)}`;
}

/** Opens a WhatsApp chat with a number; null for a hidden or missing one. */
export function whatsAppUrl(phone: string | null | undefined, message?: string): string | null {
  if (!phone || isHiddenNumber(phone)) return null;
  const digits = phoneDigits(internationalPhone(phone, company().country));
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
}

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export function formatArabicDate(dateInput: Date | string | null | undefined): string {
  if (!dateInput) return '—';
  let d: Date;
  if (dateInput instanceof Date) {
    d = dateInput;
  } else {
    const str = String(dateInput).trim();
    if (!str) return '—';
    // Handle MM/DD/YYYY or ISO timestamps safely
    const mdyMatch = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (mdyMatch) {
      d = new Date(Number(mdyMatch[3]), Number(mdyMatch[1]) - 1, Number(mdyMatch[2]));
    } else if (!str.endsWith('Z') && !/[+-]\d{2}(:\d{2})?$/.test(str)) {
      d = new Date(str.replace(' ', 'T') + 'Z');
    } else {
      d = new Date(str);
    }
  }
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS_AR[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatDateShort(dateInput: Date | string | null | undefined): string {
  const formatted = formatArabicDate(dateInput);
  return formatted === '—' ? '' : formatted;
}

export function formatArabicTime(dateInput: Date | string | null | undefined): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';
  const hours24 = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const period = hours24 >= 12 ? 'م' : 'ص';
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${minutes} ${period}`;
}

export function formatArabicDateTime(dateInput: Date | string | null | undefined): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';
  return `${formatArabicDate(d)} · ${formatArabicTime(d)}`;
}

export function formatDateTimeShort(dateInput: Date | string | null | undefined): string {
  return formatArabicDateTime(dateInput);
}

const arPluralRules = new Intl.PluralRules('ar');

export type ArabicUnit = 'minute' | 'hour' | 'day' | 'number' | 'conversation';

/**
 * Formats an Arabic singular/dual/plural unit using Intl.PluralRules('ar')
 * while keeping Western digits (0-9) consistent across the CRM.
 */
export function formatArabicUnit(unit: ArabicUnit, count: number): string {
  const n = Math.max(0, Math.floor(Math.abs(count)));
  const rule = arPluralRules.select(n);

  if (unit === 'minute') {
    if (n === 1 || rule === 'one') return 'دقيقة';
    if (n === 2 || rule === 'two') return 'دقيقتين';
    if (rule === 'few') return `${n} دقائق`;
    return `${n} دقيقة`;
  }

  if (unit === 'number') {
    if (n === 1) return 'رقم واحد';
    if (n === 2) return 'رقمين';
    return rule === 'few' ? `${n} أرقام` : `${n} رقم`;
  }

  if (unit === 'conversation') {
    if (n === 1) return 'محادثة واحدة';
    if (n === 2) return 'محادثتان';
    return rule === 'few' ? `${n} محادثات` : `${n} محادثة`;
  }

  if (unit === 'hour') {
    if (n === 1 || rule === 'one') return 'ساعة';
    if (n === 2 || rule === 'two') return 'ساعتين';
    if (rule === 'few') return `${n} ساعات`;
    return `${n} ساعة`;
  }

  // day
  if (n === 1 || rule === 'one') return 'يوم';
  if (n === 2 || rule === 'two') return 'يومين';
  if (rule === 'few') return `${n} أيام`;
  if (rule === 'many') return `${n} يوماً`;
  return `${n} يوم`;
}

export function parseUtcDate(dateInput: Date | string | null | undefined): Date | null {
  if (!dateInput) return null;
  if (dateInput instanceof Date) {
    return Number.isNaN(dateInput.getTime()) ? null : dateInput;
  }
  let str = String(dateInput).trim();
  if (!str) return null;
  if (!str.endsWith('Z') && !/[+-]\d{2}(:\d{2})?$/.test(str)) {
    str = str.replace(' ', 'T') + 'Z';
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatRelativeArabic(
  dateInput: Date | string | null | undefined,
  nowInput: Date = new Date(),
): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '—';

  const diffMs = nowInput.getTime() - d.getTime();
  const diffMinutes = Math.floor(diffMs / 60_000);

  if (diffMinutes < 1) return 'الآن';
  if (diffMinutes < 60) {
    return `منذ ${formatArabicUnit('minute', diffMinutes)}`;
  }

  const diffHours = Math.floor(diffMinutes / 60);
  const todayStart = new Date(
    nowInput.getFullYear(),
    nowInput.getMonth(),
    nowInput.getDate(),
  ).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0 && diffHours < 24) {
    return `منذ ${formatArabicUnit('hour', diffHours)}`;
  }
  if (diffDays <= 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  if (diffDays <= 30) {
    return `منذ ${formatArabicUnit('day', diffDays)}`;
  }
  return formatArabicDate(d);
}

/**
 * Unified relative date formatter for tables:
 * - Relative Arabic label for the last 7 days ("الآن", "منذ 5 د", "منذ 3 س", "أمس", "منذ 4 أيام")
 * - Arabic month date for > 7 days ("20 نوفمبر 2026")
 * - Full exact Arabic date & time in tooltip
 */
export function formatRelative7Days(
  dateInput: Date | string | null | undefined,
  nowInput: Date = new Date(),
): { label: string; tooltip: string; daysAgo: number | null } {
  const d = parseUtcDate(dateInput);
  if (!d) return { label: '—', tooltip: '', daysAgo: null };

  const tooltip = formatArabicDateTime(d);
  const diffMs = Math.max(0, nowInput.getTime() - d.getTime());
  const diffMinutes = Math.floor(diffMs / 60_000);

  const todayStart = new Date(
    nowInput.getFullYear(),
    nowInput.getMonth(),
    nowInput.getDate(),
  ).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffMinutes < 1) return { label: 'الآن', tooltip, daysAgo: 0 };
  if (diffMinutes < 60) {
    return { label: `منذ ${formatArabicUnit('minute', diffMinutes)}`, tooltip, daysAgo: 0 };
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffDays <= 0 && diffHours < 24) {
    return { label: `منذ ${formatArabicUnit('hour', diffHours)}`, tooltip, daysAgo: 0 };
  }
  if (diffDays <= 0) return { label: 'اليوم', tooltip, daysAgo: 0 };
  if (diffDays === 1) return { label: 'أمس', tooltip, daysAgo: 1 };
  if (diffDays <= 7) {
    return { label: `منذ ${formatArabicUnit('day', diffDays)}`, tooltip, daysAgo: diffDays };
  }
  return { label: formatArabicDate(d), tooltip, daysAgo: diffDays };
}

export function formatRelativeContact(dateInput: Date | string | null | undefined): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '—';

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  if (diffDays <= 30) return `منذ ${formatArabicUnit('day', diffDays)}`;
  return formatArabicDate(d);
}

/**
 * Compact relative time for Conversations list rows:
 * "الآن", "5 د", "3 س", "أمس", "20 نوفمبر" (or "20 نوفمبر 2025" for prior years).
 */
export function formatInboxRelativeTime(
  dateInput: Date | string | null | undefined,
  nowInput: Date = new Date(),
): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';

  const diffMs = nowInput.getTime() - d.getTime();
  const diffMinutes = Math.floor(diffMs / 60_000);

  if (diffMinutes < 1) return 'الآن';
  if (diffMinutes < 60) return `${diffMinutes} د`;

  const todayStart = new Date(
    nowInput.getFullYear(),
    nowInput.getMonth(),
    nowInput.getDate(),
  ).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) {
    const diffHours = Math.max(1, Math.floor(diffMinutes / 60));
    return `${diffHours} س`;
  }
  if (diffDays === 1) return 'أمس';

  if (d.getFullYear() === nowInput.getFullYear()) {
    return `${d.getDate()} ${MONTHS_AR[d.getMonth()]}`;
  }
  return formatArabicDate(d);
}

/**
 * Local calendar day key ("YYYY-MM-DD") used to group chat messages by day.
 */
export function getLocalDateKey(dateInput: Date | string | null | undefined): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Date pill label between chat days: "اليوم", "أمس", or "20 نوفمبر 2026".
 */
export function formatChatDateSeparator(
  dateInput: Date | string | null | undefined,
  nowInput: Date = new Date(),
): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';

  const todayStart = new Date(
    nowInput.getFullYear(),
    nowInput.getMonth(),
    nowInput.getDate(),
  ).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  return formatArabicDate(d);
}

/**
 * Useful presence last-seen text for Team Chat header:
 * "آخر ظهور اليوم 7:06 ص", "آخر ظهور أمس", or "آخر ظهور 20 نوفمبر".
 */
export function formatLastSeenArabic(
  dateInput: Date | string | null | undefined,
  nowInput: Date = new Date(),
): string {
  const d = parseUtcDate(dateInput);
  if (!d) return '';

  const todayStart = new Date(
    nowInput.getFullYear(),
    nowInput.getMonth(),
    nowInput.getDate(),
  ).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) {
    return `آخر ظهور اليوم ${formatArabicTime(d)}`;
  }
  if (diffDays === 1) {
    return 'آخر ظهور أمس';
  }
  if (d.getFullYear() === nowInput.getFullYear()) {
    return `آخر ظهور ${d.getDate()} ${MONTHS_AR[d.getMonth()]}`;
  }
  return `آخر ظهور ${formatArabicDate(d)}`;
}

export function normalizeDigits(str: string | null | undefined): string {
  if (!str) return '';
  return String(str)
    .replace(/[٠۰]/g, '0')
    .replace(/[١۱]/g, '1')
    .replace(/[٢۲]/g, '2')
    .replace(/[٣۳]/g, '3')
    .replace(/[٤۴]/g, '4')
    .replace(/[٥۵]/g, '5')
    .replace(/[٦۶]/g, '6')
    .replace(/[٧۷]/g, '7')
    .replace(/[٨۸]/g, '8')
    .replace(/[٩۹]/g, '9');
}

export function normalizeSearchText(text: string | null | undefined): string {
  if (!text) return '';
  return normalizeDigits(String(text))
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

/** Whether a name holds every word of a search, in any order and however its Arabic letters are written. */
export function matchesSearch(text: string, query: string): boolean {
  const name = normalizeSearchText(text);
  return normalizeSearchText(query).split(/\s+/).every((word) => name.includes(word));
}

/** Buttons and rows get a search field once there are more of them than this. */
export const SEARCH_FROM = 8;

export function matchesPhone(rawPhone: string | null | undefined, rawQuery: string | null | undefined): boolean {
  if (!rawPhone || !rawQuery) return false;
  const phoneNorm = normalizeDigits(rawPhone).toLowerCase();
  const queryNorm = normalizeDigits(rawQuery).toLowerCase().trim();
  if (phoneNorm.includes(queryNorm)) return true;

  const phoneDigits = phoneNorm.replace(/\D/g, '');
  const queryDigits = queryNorm.replace(/\D/g, '');
  if (queryDigits.length < 2) return false;

  if (phoneDigits.includes(queryDigits)) return true;
  // A local number is stored with its country code instead of the leading zero.
  const local = queryDigits.replace(/^0+/, '');
  return local.length >= 2 && phoneDigits.includes(local);
}

/** Keeps the order inside a name or number that stands in Arabic text, such as "+90...". */
export const isolate = (text: string): string => `\u2068${text}\u2069`;
