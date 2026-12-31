import type {
  CoreMetricType,
  LeaderboardEntry,
  PerformanceRange,
} from '../api/performance.api';
import { normalizeSearchText, parseUtcDate } from './format.ts';

/**
 * Computes ISO start/end boundaries for performance API calls.
 */
export function computePerformanceIsoRange(
  range: PerformanceRange,
  customStart?: string,
  customEnd?: string,
  now: Date = new Date(),
): { startDate?: string; endDate?: string } {
  if (range === 'all_time') return {};

  if (range === 'custom') {
    const res: { startDate?: string; endDate?: string } = {};
    if (customStart) {
      const start = new Date(`${customStart}T00:00:00.000Z`);
      if (!Number.isNaN(start.getTime())) res.startDate = start.toISOString();
    }
    if (customEnd) {
      const end = new Date(`${customEnd}T23:59:59.999Z`);
      if (!Number.isNaN(end.getTime())) res.endDate = end.toISOString();
    }
    return res;
  }

  const endDate = now.toISOString();
  if (range === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return { startDate: start.toISOString(), endDate };
  }

  const days = range === 'this_week' ? 7 : 30;
  const start = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { startDate: start.toISOString(), endDate };
}

/**
 * Computes YYYY-MM-DD local date boundaries for the Attendance Report API.
 */
export function computeAttendanceDates(
  range: PerformanceRange,
  now: Date = new Date(),
): { start: string; end: string } {
  const formatYmd = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const end = formatYmd(now);
  if (range === 'today') {
    return { start: end, end };
  }
  if (range === 'this_week') {
    const start = new Date(now.getTime() - 6 * 24 * 3600 * 1000);
    return { start: formatYmd(start), end };
  }
  if (range === 'this_month') {
    const start = new Date(now.getTime() - 29 * 24 * 3600 * 1000);
    return { start: formatYmd(start), end };
  }
  if (range === 'all_time') {
    const start = new Date(now.getTime() - 365 * 24 * 3600 * 1000);
    return { start: formatYmd(start), end };
  }
  return { start: '', end: '' };
}

export function sortLeaderboardEntries(
  entries: LeaderboardEntry[],
  metric: CoreMetricType | 'fair' = 'fair',
): LeaderboardEntry[] {
  const list = [...entries];
  list.sort((a, b) => {
    switch (metric) {
      case 'revenue':
        return b.revenue - a.revenue;
      case 'orders':
        return b.ordersCount - a.ordersCount;
      case 'customers':
        return b.uniqueCustomers - a.uniqueCustomers;
      case 'conversion':
        return b.conversionRate - a.conversionRate;
      case 'fair':
      default:
        return (
          (b.fairScore ?? b.conversionRate) - (a.fairScore ?? a.conversionRate) ||
          b.leadsConverted - a.leadsConverted ||
          b.revenue - a.revenue
        );
    }
  });
  return list;
}

export function filterLeaderboardEntries(
  entries: LeaderboardEntry[],
  options: { query?: string; department?: string },
): LeaderboardEntry[] {
  const q = normalizeSearchText(options.query);
  const dep = options.department || 'all';
  return entries.filter((emp) => {
    if (dep !== 'all' && emp.department !== dep) return false;
    if (!q) return true;
    const nameMatch = normalizeSearchText(emp.userName).includes(q);
    const roleMatch = normalizeSearchText(getRoleLabelAr(emp.userRole)).includes(q);
    const deptMatch = normalizeSearchText(emp.department).includes(q);
    return nameMatch || roleMatch || deptMatch;
  });
}

export function getRoleLabelAr(role: string | null | undefined): string {
  switch (role) {
    case 'admin':
      return 'مدير النظام';
    case 'sales_supervisor':
      return 'مشرف مبيعات';
    case 'sales_rep':
      return 'موظف مبيعات';
    case 'tech_support':
    case 'support':
      return 'دعم فني';
    default:
      return role || 'موظف';
  }
}

export function formatDelayDuration(minutes: number): string {
  const mins = Math.max(0, Math.round(minutes || 0));
  const hours = Math.floor(mins / 60);
  const remaining = mins % 60;
  if (hours === 0) return `${remaining} دقيقة`;
  return `${hours} س و ${remaining} د`;
}

export function getComplianceTone(pct: number): 'positive' | 'warning' | 'critical' {
  if (pct >= 90) return 'positive';
  if (pct >= 70) return 'warning';
  return 'critical';
}

export function formatTime24(isoStr: string | null | undefined, timezone: string): string {
  const d = parseUtcDate(isoStr);
  if (!d) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function downloadCsvFile(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const csv = buildCsvContent(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}

export function formatHoursMinutesShort(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '';
  const mins = Math.max(0, Math.round(minutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} د`;
  if (m === 0) return `${h} س`;
  return `${h} س ${m} د`;
}

export function computeSessionDurationMinutes(
  checkInIso?: string | null,
  checkOutIso?: string | null,
): number | null {
  const start = parseUtcDate(checkInIso);
  const end = parseUtcDate(checkOutIso);
  if (!start || !end) return null;
  const diff = end.getTime() - start.getTime();
  if (diff < 0) return null;
  return Math.round(diff / 60_000);
}

/**
 * Returns attendance note only if it provides context beyond the system auto-generated status text.
 */
export function getNoteBeyondStatus(
  status: string,
  _delayMinutes: number,
  rawNote?: string | null,
): string | null {
  const note = (rawNote || '').trim();
  if (!note) return null;

  const autoPatterns = [
    /^حضور منضبط في الموعد/,
    /^تأخير \d+ دقيقة/,
    /^تسجيل دخول من جهاز شخصي غير معتمد/,
    /^تسجيل دخول خارج نافذة الوردية/,
  ];

  if (autoPatterns.some((re) => re.test(note))) {
    return null;
  }

  if (status === 'on_time' && note === 'في الموعد') return null;
  if (status === 'non_company_device' && note === 'جهاز غير معتمد') return null;

  return note;
}
