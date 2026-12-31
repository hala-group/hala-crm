import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvContent,
  computeAttendanceDates,
  computePerformanceIsoRange,
  computeSessionDurationMinutes,
  filterLeaderboardEntries,
  formatDelayDuration,
  formatHoursMinutesShort,
  getComplianceTone,
  getNoteBeyondStatus,
  getRoleLabelAr,
  sortLeaderboardEntries,
} from './performance.ts';
import { formatShortDeviceName } from './device-info.ts';
import type { LeaderboardEntry } from '../api/performance.api';

function makeRep(overrides: Partial<LeaderboardEntry>): LeaderboardEntry {
  return {
    rank: 1,
    userId: 'u1',
    userName: 'سارة علي',
    userRole: 'sales_rep',
    department: 'المبيعات',
    tenureDays: 120,
    tenureLabel: '120 يوم',
    ordersCount: 10,
    revenue: 1500,
    leadsAssigned: 20,
    leadsConverted: 7,
    conversionRate: 35,
    fairScore: 22.8,
    isSmallSample: false,
    conversionTrend: '0%',
    conversionTrendDirection: 'up',
    uniqueCustomers: 8,
    dominantSource: 'واتساب',
    dominantSourcePercentage: 80,
    isTopPerformer: false,
    needsSupportAlert: false,
    sourcesBreakdown: [],
    trendWeekly: [],
    trendMonthly: [],
    ...overrides,
  };
}

describe('performance utils', () => {
  it('computes ISO date range for today, week, month, custom, and all_time', () => {
    const fixed = new Date(2026, 10, 20, 14, 30, 0);
    assert.deepEqual(computePerformanceIsoRange('all_time', undefined, undefined, fixed), {});

    const today = computePerformanceIsoRange('today', undefined, undefined, fixed);
    assert.equal(today.endDate, fixed.toISOString());
    assert.equal(new Date(today.startDate!).getHours(), 0);

    const week = computePerformanceIsoRange('this_week', undefined, undefined, fixed);
    assert.equal(
      new Date(week.endDate!).getTime() - new Date(week.startDate!).getTime(),
      7 * 24 * 60 * 60 * 1000,
    );

    const custom = computePerformanceIsoRange('custom', '2026-11-01', '2026-11-15', fixed);
    assert.equal(custom.startDate, '2026-11-01T00:00:00.000Z');
    assert.equal(custom.endDate, '2026-11-15T23:59:59.999Z');
  });

  it('computes YYYY-MM-DD bounds for attendance report', () => {
    const fixed = new Date(2026, 10, 20, 14, 0, 0);
    assert.deepEqual(computeAttendanceDates('today', fixed), {
      start: '2026-11-20',
      end: '2026-11-20',
    });
    assert.deepEqual(computeAttendanceDates('this_week', fixed), {
      start: '2026-11-14',
      end: '2026-11-20',
    });
  });

  it('sorts leaderboard entries by any of the 4 core metrics', () => {
    const reps = [
      makeRep({ userId: 'a', conversionRate: 20, revenue: 5000, ordersCount: 5, uniqueCustomers: 12 }),
      makeRep({ userId: 'b', conversionRate: 50, revenue: 2000, ordersCount: 15, uniqueCustomers: 7 }),
    ];

    assert.deepEqual(
      sortLeaderboardEntries(reps, 'conversion').map((r) => r.userId),
      ['b', 'a'],
    );
    assert.deepEqual(
      sortLeaderboardEntries(reps, 'revenue').map((r) => r.userId),
      ['a', 'b'],
    );
    assert.deepEqual(
      sortLeaderboardEntries(reps, 'orders').map((r) => r.userId),
      ['b', 'a'],
    );
    assert.deepEqual(
      sortLeaderboardEntries(reps, 'customers').map((r) => r.userId),
      ['a', 'b'],
    );
  });

  it('filters leaderboard entries by Arabic normalized query and department', () => {
    const reps = [
      makeRep({ userId: '1', userName: 'أحمد محمد', department: 'المبيعات المباشرة' }),
      makeRep({ userId: '2', userName: 'مريم حسن', department: 'التجديد' }),
    ];
    assert.equal(filterLeaderboardEntries(reps, { query: 'احمد', department: 'all' }).length, 1);
    assert.equal(filterLeaderboardEntries(reps, { query: '', department: 'التجديد' })[0].userId, '2');
  });

  it('formats delay duration, compliance thresholds, and role labels cleanly', () => {
    assert.equal(formatDelayDuration(45), '45 دقيقة');
    assert.equal(formatDelayDuration(135), '2 س و 15 د');
    assert.equal(getComplianceTone(92), 'positive');
    assert.equal(getComplianceTone(75), 'warning');
    assert.equal(getComplianceTone(60), 'critical');
    assert.equal(getRoleLabelAr('sales_supervisor'), 'مشرف مبيعات');
  });

  it('formats short device names and escapes CSV content with UTF-8 BOM', () => {
    assert.equal(formatShortDeviceName('Microsoft Edge على Windows 10/11'), 'Edge · Windows');
    assert.equal(formatShortDeviceName('Apple Safari / Macintosh'), 'Safari · macOS');

    const csv = buildCsvContent(['الاسم', 'ملاحظة'], [['أحمد', 'قيمة "خاصة", سطر']]);
    assert.equal(csv.startsWith('\uFEFFالاسم,ملاحظة\r\n'), true);
    assert.equal(csv.includes('"قيمة ""خاصة"", سطر"'), true);
  });

  it('formats session durations, and suppresses redundant attendance notes', () => {
    assert.equal(formatHoursMinutesShort(535), '8 س 55 د');
    assert.equal(
      computeSessionDurationMinutes('2026-11-20T20:03:00Z', '2026-11-21T04:58:00Z'),
      535,
    );
    assert.equal(getNoteBeyondStatus('on_time', 0, 'حضور منضبط في الموعد'), null);
    assert.equal(getNoteBeyondStatus('late', 20, 'إذن مسبق من المشرف'), 'إذن مسبق من المشرف');
  });
});
