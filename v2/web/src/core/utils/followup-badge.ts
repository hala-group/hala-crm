export type FollowUpSeverity = 'upcoming' | 'warning' | 'danger' | 'critical';

export type FollowUpBadgeTone = 'neutral' | 'warning' | 'critical' | 'critical-solid';

export interface FollowUpBadgeInfo {
  severity: FollowUpSeverity;
  tone: FollowUpBadgeTone;
  label: string;
  tooltip: string;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const THREE_DAYS_MS = 3 * DAY_MS;
export const STALE_DAYS_THRESHOLD = 14;
const STALE_MS = STALE_DAYS_THRESHOLD * DAY_MS;

const minuteUnitFmt = new Intl.NumberFormat('ar-EG-u-nu-latn', {
  style: 'unit',
  unit: 'minute',
  unitDisplay: 'long',
});

const hourUnitFmt = new Intl.NumberFormat('ar-EG-u-nu-latn', {
  style: 'unit',
  unit: 'hour',
  unitDisplay: 'long',
});

const dayUnitFmt = new Intl.NumberFormat('ar-EG-u-nu-latn', {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'long',
});

const relativeDayFmt = new Intl.RelativeTimeFormat('ar-EG-u-nu-latn', {
  numeric: 'auto',
});

const time24Fmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const shortDateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  day: 'numeric',
  month: 'short',
});

const fullDateTimeFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function parseFollowUpDate(input: Date | string | null | undefined): Date | null {
  if (!input) return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  let str = String(input).trim();
  if (!str) return null;
  if (!str.endsWith('Z') && !/[+-]\d{2}(:\d{2})?$/.test(str)) {
    str = str.replace(' ', 'T') + 'Z';
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Computes the follow-up badge severity, semantic tone, Arabic label (via Intl),
 * and exact datetime tooltip for a lead card.
 *
 * Severity ladder:
 * - upcoming (future): neutral
 * - overdue < 24h: warning
 * - overdue 1–3 days (24h..72h): danger (soft critical)
 * - overdue > 3 days (>72h): critical (solid background + distinct phrasing)
 */
export function getFollowUpBadge(
  followUpAt: Date | string | null | undefined,
  options?: { now?: Date; stage?: string }
): FollowUpBadgeInfo | null {
  if (options?.stage === 'converted' || options?.stage === 'closed') {
    return null;
  }

  const target = parseFollowUpDate(followUpAt);
  if (!target) return null;

  const now = options?.now ?? new Date();
  const diffMs = target.getTime() - now.getTime();
  const tooltip = `موعد المتابعة: ${fullDateTimeFmt.format(target)}`;

  // 1. Upcoming (future)
  if (diffMs > 0) {
    const nowDayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const targetDayStart = new Date(
      target.getFullYear(),
      target.getMonth(),
      target.getDate()
    ).getTime();
    const calendarDayDiff = Math.round((targetDayStart - nowDayStart) / DAY_MS);

    let label: string;
    if (calendarDayDiff <= 0) {
      label = `موعد ${time24Fmt.format(target)}`;
    } else if (calendarDayDiff <= 7) {
      label = relativeDayFmt.format(calendarDayDiff, 'day');
    } else {
      label = `موعد ${shortDateFmt.format(target)}`;
    }

    return {
      severity: 'upcoming',
      tone: 'neutral',
      label,
      tooltip,
    };
  }

  // Overdue (diffMs <= 0)
  const overdueMs = -diffMs;

  // 2. Overdue < 24 hours -> warning
  if (overdueMs < HOUR_MS) {
    const mins = Math.floor(overdueMs / MINUTE_MS);
    return {
      severity: 'warning',
      tone: 'warning',
      label: mins === 0 ? 'مستحق الآن' : `متأخر ${minuteUnitFmt.format(mins)}`,
      tooltip,
    };
  }

  if (overdueMs < DAY_MS) {
    const hours = Math.floor(overdueMs / HOUR_MS);
    return {
      severity: 'warning',
      tone: 'warning',
      label: `متأخر ${hourUnitFmt.format(hours)}`,
      tooltip,
    };
  }

  // 3. Overdue 1–3 days (inclusive: 24h .. 72h) -> danger
  if (overdueMs <= THREE_DAYS_MS) {
    const days = Math.min(3, Math.max(1, Math.floor(overdueMs / DAY_MS)));
    return {
      severity: 'danger',
      tone: 'critical',
      label: `متأخر ${dayUnitFmt.format(days)}`,
      tooltip,
    };
  }

  // 4. Overdue > 3 days -> critical (solid background + distinct phrasing)
  const days = Math.max(4, Math.ceil(overdueMs / DAY_MS));
  return {
    severity: 'critical',
    tone: 'critical-solid',
    label: `تأخر حرج · ${dayUnitFmt.format(days)}`,
    tooltip,
  };
}

/**
 * Returns true when an open lead's follow-up is overdue by more than 14 days.
 */
export function isLeadStale(
  followUpAt: Date | string | null | undefined,
  options?: { now?: Date; stage?: string }
): boolean {
  if (options?.stage === 'converted' || options?.stage === 'closed') {
    return false;
  }
  const target = parseFollowUpDate(followUpAt);
  if (!target) return false;
  const now = options?.now ?? new Date();
  return now.getTime() - target.getTime() > STALE_MS;
}
