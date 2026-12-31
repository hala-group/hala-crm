/**
 * Hours in which customers may be called.
 * Defaults to 09:00 AM - 09:00 PM (540 - 1260 minutes) in the customer's local time.
 * Editable by admins in Company & Attendance settings.
 */

export interface CallWindowConfig {
  startTime: string; // HH:mm (24h), e.g. "09:00"
  endTime: string; // HH:mm (24h), e.g. "21:00"
}

export const DEFAULT_CALL_WINDOW: CallWindowConfig = {
  startTime: '09:00',
  endTime: '21:00',
};

export const CALL_WINDOW_UPDATED_EVENT = 'hala:call-window-updated';
const STORAGE_PREFIX = 'hala_call_window_';

function isValidTime24(val: unknown): val is string {
  return typeof val === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(val.trim());
}

export function time24ToMinutes(hhmm: string): number {
  if (!isValidTime24(hhmm)) return 0;
  const [h, m] = hhmm.split(':').map((n) => parseInt(n, 10));
  return h * 60 + m;
}

export function readCallWindowConfig(tenantId?: string | null): CallWindowConfig {
  try {
    const key = `${STORAGE_PREFIX}${tenantId || 'default'}`;
    const raw = localStorage.getItem(key);
    if (!raw) return { ...DEFAULT_CALL_WINDOW };
    const parsed = JSON.parse(raw) as Partial<CallWindowConfig>;
    if (isValidTime24(parsed?.startTime) && isValidTime24(parsed?.endTime)) {
      return { startTime: parsed.startTime, endTime: parsed.endTime };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_CALL_WINDOW };
}

export function saveCallWindowConfig(
  config: CallWindowConfig,
  tenantId?: string | null,
): CallWindowConfig {
  const clean: CallWindowConfig = {
    startTime: isValidTime24(config.startTime) ? config.startTime : DEFAULT_CALL_WINDOW.startTime,
    endTime: isValidTime24(config.endTime) ? config.endTime : DEFAULT_CALL_WINDOW.endTime,
  };
  try {
    const key = `${STORAGE_PREFIX}${tenantId || 'default'}`;
    localStorage.setItem(key, JSON.stringify(clean));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CALL_WINDOW_UPDATED_EVENT, { detail: clean }));
    }
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function formatMinutesArabic12(totalMinutes: number): string {
  const norm = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const period = h24 >= 12 ? 'م' : 'ص';
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}
