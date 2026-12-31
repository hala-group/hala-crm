import type { ReportMetric } from '../api/service-reports.api';

export type ReportRange = 'today' | 'last_7_days' | 'this_month' | 'last_month' | 'all_time' | 'custom';

export const REPORT_RANGES: { value: ReportRange; label: string }[] = [
  { value: 'today', label: 'اليوم' },
  { value: 'last_7_days', label: 'آخر 7 أيام' },
  { value: 'this_month', label: 'هذا الشهر' },
  { value: 'last_month', label: 'الشهر الماضي' },
  { value: 'all_time', label: 'كل الفترات' },
  { value: 'custom', label: 'فترة مخصصة' },
];

const dayOf = (text: string): [number, number, number] | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return match && [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
};

/**
 * Start and end of a period in the user's own time. The end is never later than now,
 * so that a list opened from the report holds the records that the report counted.
 */
export function reportPeriod(
  range: ReportRange,
  from: string,
  to: string,
  now = new Date(),
): { startDate?: string; endDate: string } {
  const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const between = (start: Date | null, end: Date = now) => ({
    startDate: start?.toISOString(),
    endDate: (end < now ? end : now).toISOString(),
  });
  switch (range) {
    case 'today':
      return between(new Date(year, month, day));
    case 'last_7_days':
      return between(new Date(year, month, day - 6));
    case 'this_month':
      return between(new Date(year, month, 1));
    case 'last_month':
      return between(new Date(year, month - 1, 1), new Date(year, month, 1, 0, 0, 0, -1));
    case 'custom': {
      const [first, last] = [dayOf(from), dayOf(to)];
      return between(
        first && new Date(...first),
        last ? new Date(last[0], last[1], last[2] + 1, 0, 0, 0, -1) : now,
      );
    }
    default:
      return between(null);
  }
}

/** The list that a number of the report opens. */
export interface OpenList {
  metric: ReportMetric;
  serviceId?: string;
  stage?: string;
}

const METRICS: ReportMetric[] = ['leads', 'ordered', 'orders', 'without_service'];

/** Kept in the address, so that "back" from a lead or an order returns to the same list. */
export const listToParam = ({ metric, serviceId = '', stage = '' }: OpenList): string =>
  [metric, serviceId, stage].join('.').replace(/\.+$/, '');

export function listFromParam(param: string | null): OpenList | null {
  const [metric, serviceId, stage] = (param ?? '').split('.');
  if (!METRICS.includes(metric as ReportMetric)) return null;
  return { metric: metric as ReportMetric, serviceId: serviceId || undefined, stage: stage || undefined };
}
