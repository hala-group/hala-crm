import { useCallback, useEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import {
  downloadAttendanceExcel,
  type AttendanceReportFilters,
} from '../../core/api/attendance.api';
import {
  getPerformanceKpis,
  getPerformanceLeaderboard,
  type LeaderboardEntry,
  type PerformanceKpis,
  type PerformanceRange,
} from '../../core/api/performance.api';
import { useDomains } from '../../core/context/DomainContext';
import { company } from '../../core/utils/company';
import { downloadCsvFile, getRoleLabelAr } from '../../core/utils/performance';
import { Alert } from '../../ui';
import { PerformanceHeader } from './components/PerformanceHeader';
import { AttendanceReportView } from './views/AttendanceReportView';
import { LeadSourcesView } from './views/LeadSourcesView';
import { PerformanceOverviewView } from './views/PerformanceOverviewView';
import { RepDetailView } from './views/RepDetailView';
import { TeamLeaderboardView } from './views/TeamLeaderboardView';

export function PerformancePage() {
  const location = useLocation();
  const isAttendanceRoute = location.pathname.startsWith('/performance/attendance');
  const isRepDetailRoute = location.pathname.startsWith('/performance/reps/');
  const isSourcesRoute = location.pathname.startsWith('/performance/sources');

  const { version: domainVersion } = useDomains();
  const [range, setRange] = useState<PerformanceRange>('this_month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [appliedCustomRange, setAppliedCustomRange] = useState<{
    start: string;
    end: string;
    version: number;
  }>({ start: '', end: '', version: 0 });

  const [kpis, setKpis] = useState<PerformanceKpis | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const attendanceFiltersRef = useRef<AttendanceReportFilters>({});

  const syncAttendanceExportFilters = useCallback((filters: AttendanceReportFilters) => {
    attendanceFiltersRef.current = filters;
  }, []);

  useEffect(() => {
    if (range === 'custom' && (!appliedCustomRange.start || !appliedCustomRange.end)) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const filter = {
      range,
      startDate: range === 'custom' ? appliedCustomRange.start : undefined,
      endDate: range === 'custom' ? appliedCustomRange.end : undefined,
    };

    Promise.all([getPerformanceKpis(filter), getPerformanceLeaderboard(filter)])
      .then(([k, lb]) => {
        if (cancelled) return;
        setKpis(k);
        setLeaderboard(lb);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'فشل تحميل مؤشرات الأداء');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [range, appliedCustomRange, domainVersion]);

  const handleRangeChange = (next: PerformanceRange) => {
    setRange(next);
  };

  const handleApplyCustomRange = () => {
    if (!customStart || !customEnd) return;
    setAppliedCustomRange((prev) => ({
      start: customStart,
      end: customEnd,
      version: prev.version + 1,
    }));
  };

  const handleExport = async () => {
    if (isAttendanceRoute) {
      setIsExporting(true);
      try {
        const filters = attendanceFiltersRef.current;
        const blob = await downloadAttendanceExcel(filters);
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `attendance-report-${filters.startDate || 'all'}-to-${
          filters.endDate || 'all'
        }.xlsx`;
        a.click();
        window.URL.revokeObjectURL(url);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر تصدير ملف الحضور');
      } finally {
        setIsExporting(false);
      }
      return;
    }

    if (isSourcesRoute) {
      const sources = kpis?.companyLeadSources ?? [];
      downloadCsvFile(
        `lead-sources-${range}.csv`,
        [
          'المصدر',
          'حصة السوق (%)',
          'العملاء المستلمون',
          'العملاء المحولون',
          'معدل التحويل',
          'متوسط قيمة الصفقة',
          'إجمالي الإيرادات',
        ],
        sources.map((s) => [
          s.sourceLabel,
          s.marketSharePercentage,
          s.leadsReceived,
          s.leadsConverted,
          s.conversionRateFormatted,
          s.avgDealValueFormatted,
          s.totalRevenueFormatted,
        ]),
      );
      return;
    }

    downloadCsvFile(
      `team-performance-${range}.csv`,
      [
        'الترتيب',
        'الموظف',
        'الدور',
        'معدل التحويل (%)',
        'المحولون / المعينون',
        `الإيرادات (${company().currency})`,
        'الطلبات',
        'العملاء الفريدون',
      ],
      leaderboard.map((row, idx) => [
        idx + 1,
        row.userName,
        getRoleLabelAr(row.userRole),
        `${row.conversionRate}%`,
        `${row.leadsConverted} / ${row.leadsAssigned}`,
        row.revenue,
        row.ordersCount,
        row.uniqueCustomers,
      ]),
    );
  };

  return (
    <div className="stripe-stack">
      {!isRepDetailRoute && (
        <PerformanceHeader
          activeRange={range}
          onRangeChange={handleRangeChange}
          customStart={customStart}
          customEnd={customEnd}
          onCustomStartChange={setCustomStart}
          onCustomEndChange={setCustomEnd}
          onApplyCustomRange={handleApplyCustomRange}
          onExport={() => void handleExport()}
          isExporting={isExporting}
          exportDisabled={loading && !isAttendanceRoute}
        />
      )}

      {error && !isAttendanceRoute && (
        <Alert tone="critical" title="تعذر تحميل مؤشرات الأداء">
          {error}
        </Alert>
      )}

      <Routes>
        <Route
          index
          element={
            <PerformanceOverviewView
              kpis={kpis}
              leaderboard={leaderboard}
              loading={loading}
            />
          }
        />
        <Route
          path="leaderboard"
          element={
            <TeamLeaderboardView
              leaderboard={leaderboard}
              loading={loading}
            />
          }
        />
        <Route
          path="sources"
          element={<LeadSourcesView kpis={kpis} loading={loading} />}
        />
        <Route
          path="attendance"
          element={
            <AttendanceReportView
              range={range}
              customStart={appliedCustomRange.start || customStart}
              customEnd={appliedCustomRange.end || customEnd}
              customAppliedVersion={appliedCustomRange.version}
              onSyncDatesToExport={syncAttendanceExportFilters}
            />
          }
        />
        <Route
          path="reps/:repId"
          element={<RepDetailView leaderboard={leaderboard} loading={loading} />}
        />
      </Routes>
    </div>
  );
}
