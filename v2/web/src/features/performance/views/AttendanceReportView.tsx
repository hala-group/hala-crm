import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Info,
  XCircle,
} from 'lucide-react';
import {
  getAttendanceReport,
  type AttendanceKpis,
  type AttendanceRecordItem,
  type AttendanceStatusType,
  type ShiftConfig,
} from '../../../core/api/attendance.api';
import type { PerformanceRange } from '../../../core/api/performance.api';
import { getUsers, type TeamUser } from '../../../core/api/users.api';
import { useAuth } from '../../../core/context/AuthContext';
import { useCompany } from '../../../core/context/CompanyContext';
import { getFriendlyTimezoneName } from '../../../core/utils/calling-time';
import { formatShortDeviceName } from '../../../core/utils/device-info';
import { formatArabicDate } from '../../../core/utils/format';
import {
  computeAttendanceDates,
  computeSessionDurationMinutes,
  formatTime24,
  formatDelayDuration,
  formatHoursMinutesShort,
  getComplianceTone,
  getNoteBeyondStatus,
  getRoleLabelAr,
} from '../../../core/utils/performance';
import {
  Alert,
  Avatar,
  Badge,
  Checkbox,
  PageModule,
  Pagination,
  Select,
  type BadgeTone,
} from '../../../ui';

export interface AttendanceReportViewProps {
  range: PerformanceRange;
  customStart: string;
  customEnd: string;
  customAppliedVersion: number;
  onSyncDatesToExport: (dates: {
    startDate?: string;
    endDate?: string;
    userId?: string;
    supervisorId?: string;
    status?: string;
    excludeAdminsAndTest?: boolean;
  }) => void;
}

const EMPTY_KPIS: AttendanceKpis = {
  totalRecords: 0,
  onTimeCount: 0,
  lateCount: 0,
  nonCompanyCount: 0,
  outOfShiftCount: 0,
  totalDelayMinutes: 0,
  companyDeviceLogins: 0,
  onTimePercentage: 100,
};

function getPeriodLabel(range: PerformanceRange): string {
  switch (range) {
    case 'today':
      return 'اليوم';
    case 'this_week':
      return 'هذا الأسبوع';
    case 'this_month':
      return 'هذا الشهر';
    case 'custom':
      return 'فترة مخصصة';
    default:
      return 'كل السجلات';
  }
}

function getStatusBadgeMeta(status: AttendanceStatusType | string): {
  label: string;
  tone: BadgeTone;
  icon: typeof CheckCircle2;
} {
  switch (status) {
    case 'on_time':
      return { label: 'في الموعد', tone: 'positive', icon: CheckCircle2 };
    case 'late':
      return { label: 'متأخر', tone: 'critical', icon: AlertCircle };
    case 'non_company_device':
      return { label: 'جهاز غير معتمد', tone: 'warning', icon: AlertTriangle };
    case 'out_of_shift':
      return { label: 'خارج الوردية', tone: 'neutral', icon: Clock };
    case 'absent':
      return { label: 'غياب', tone: 'critical', icon: XCircle };
    default:
      return { label: status, tone: 'neutral', icon: Info };
  }
}

function KpiComparison({
  current,
  previous,
  invertGood = false,
  suffix = '%',
}: {
  current: number;
  previous: number | null | undefined;
  invertGood?: boolean;
  suffix?: string;
}) {
  if (previous === null || previous === undefined) return null;
  if (previous === 0 && current === 0) return null;
  const pctChange =
    previous > 0 ? Math.round(((current - previous) / previous) * 1000) / 10 : current > 0 ? 100 : 0;
  if (pctChange === 0) return null;
  const isUp = pctChange > 0;
  const isGood = invertGood ? !isUp : isUp;

  return (
    <span className={`perf-period-delta tabular-nums ${isGood ? 'is-up' : 'is-down'}`}>
      {isUp ? (
        <ArrowUpRight size={13} aria-hidden="true" />
      ) : (
        <ArrowDownRight size={13} aria-hidden="true" />
      )}
      <span dir="ltr">
        {isUp ? '+' : ''}
        {pctChange}
        {suffix}
      </span>
      <span>عن الفترة السابقة</span>
    </span>
  );
}

export function AttendanceReportView({
  range,
  customStart,
  customEnd,
  customAppliedVersion,
  onSyncDatesToExport,
}: AttendanceReportViewProps) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [records, setRecords] = useState<AttendanceRecordItem[]>([]);
  const [kpis, setKpis] = useState<AttendanceKpis>(EMPTY_KPIS);
  const [previousKpis, setPreviousKpis] = useState<AttendanceKpis | null>(null);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [shiftConfig, setShiftConfig] = useState<ShiftConfig | null>(null);
  const { timezone } = useCompany();
  const shiftTimezone = shiftConfig?.shift_timezone || timezone;
  const [resolvedRange, setResolvedRange] = useState<{ start: string; end: string }>({
    start: '',
    end: '',
  });
  const [usersList, setUsersList] = useState<TeamUser[]>([]);
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [selectedSupervisorId, setSelectedSupervisorId] = useState<string>('');
  const [excludeAdminsAndTest, setExcludeAdminsAndTest] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getUsers()
      .then((list) => {
        if (active) setUsersList(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const dates =
        range === 'custom' && customStart && customEnd
          ? { start: customStart, end: customEnd }
          : computeAttendanceDates(range);

      setResolvedRange(dates);
      const filters = {
        startDate: dates.start || undefined,
        endDate: dates.end || undefined,
        userId: selectedUserId || undefined,
        supervisorId: selectedSupervisorId || undefined,
        status: selectedStatus !== 'all' ? selectedStatus : undefined,
        excludeAdminsAndTest,
      };
      onSyncDatesToExport(filters);

      const res = await getAttendanceReport(filters);
      setRecords(res.records);
      setKpis(res.kpis);
      setPreviousKpis(res.previousKpis);
      setHiddenCount(res.hiddenCount);
      setShiftConfig(res.shiftConfig);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشل تحميل تقرير الحضور');
    } finally {
      setLoading(false);
    }
  }, [
    range,
    customStart,
    customEnd,
    customAppliedVersion,
    selectedStatus,
    selectedUserId,
    selectedSupervisorId,
    excludeAdminsAndTest,
    onSyncDatesToExport,
  ]);

  useEffect(() => {
    setPage(1);
  }, [range, customStart, customEnd, selectedStatus, selectedUserId, selectedSupervisorId, excludeAdminsAndTest, pageSize]);

  useEffect(() => {
    if (range === 'custom' && (!customStart || !customEnd)) {
      return;
    }
    void loadReport();
  }, [loadReport, range, customStart, customEnd]);

  const supervisorsList = useMemo(
    () =>
      usersList.filter((u) => u.role === 'sales_supervisor' || u.role === 'admin'),
    [usersList],
  );

  const userOptions = useMemo(
    () => [
      { value: '', label: 'الموظف: الكل' },
      ...usersList.map((u) => ({
        value: u.id,
        label:
          u.role && u.role !== 'sales_rep'
            ? `${u.name} (${getRoleLabelAr(u.role)})`
            : u.name,
      })),
    ],
    [usersList],
  );

  const supervisorOptions = useMemo(
    () => [
      { value: '', label: 'فريق المشرف: الكل' },
      ...supervisorsList.map((s) => ({
        value: s.id,
        label: `فريق: ${s.name}`,
      })),
    ],
    [supervisorsList],
  );

  const hasActiveFilters =
    selectedStatus !== 'all' || Boolean(selectedUserId) || Boolean(selectedSupervisorId);

  const clearAllFilters = () => {
    setSelectedStatus('all');
    setSelectedUserId('');
    setSelectedSupervisorId('');
  };

  const totalPages = Math.max(1, Math.ceil(records.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedRecords = useMemo(() => {
    const startIdx = (safePage - 1) * pageSize;
    return records.slice(startIdx, startIdx + pageSize);
  }, [records, safePage, pageSize]);

  // Group current page records under shift_date headers
  const groupedByDate = useMemo(() => {
    const groups: Array<{ date: string; headerLabel: string; items: AttendanceRecordItem[] }> = [];
    const map = new Map<string, { date: string; headerLabel: string; items: AttendanceRecordItem[] }>();
    for (const r of paginatedRecords) {
      let g = map.get(r.shift_date);
      if (!g) {
        const dayPrefix = r.day_name_ar ? `${r.day_name_ar} ` : '';
        g = {
          date: r.shift_date,
          headerLabel: `${dayPrefix}${formatArabicDate(r.shift_date)}`,
          items: [],
        };
        map.set(r.shift_date, g);
        groups.push(g);
      }
      g.items.push(r);
    }
    return groups;
  }, [paginatedRecords]);

  const compTone = getComplianceTone(kpis.onTimePercentage);
  const compColorVar =
    compTone === 'positive'
      ? 'var(--stripe-positive-fg)'
      : compTone === 'warning'
        ? 'var(--stripe-warning-fg)'
        : 'var(--stripe-critical-fg)';
  const compBarVar =
    compTone === 'positive'
      ? 'var(--stripe-positive-dot)'
      : compTone === 'warning'
        ? 'var(--stripe-warning-dot)'
        : 'var(--stripe-critical-dot)';

  return (
    <div className="perf-section-stack">
      <div className="perf-att-topmeta">
        {shiftConfig && (
          <div className="perf-att-policy-inline">
            <span className="perf-att-policy-text tabular-nums">
              الوردية{' '}
              <bdi dir="ltr">
                {shiftConfig.shift_start_time}-{shiftConfig.shift_end_time}
              </bdi>{' '}
              ({getFriendlyTimezoneName(shiftTimezone)}) · سماح {shiftConfig.grace_period_minutes} د ·{' '}
              <Link
                to="/settings?tab=company#shift-policy"
                className="perf-policy-link-btn"
              >
                تفاصيل السياسة
              </Link>
            </span>
          </div>
        )}

        <div className="perf-att-exclude-row">
          <label className="perf-att-toggle-label">
            <Checkbox
              checked={excludeAdminsAndTest}
              onChange={setExcludeAdminsAndTest}
              ariaLabel="استبعاد الحسابات الإدارية والتجريبية"
            />
            <span>استبعاد الحسابات الإدارية والتجريبية</span>
          </label>
          {excludeAdminsAndTest && hiddenCount > 0 && (
            <span className="perf-att-hidden-pill tabular-nums">
              {hiddenCount} سجلاً مخفياً
            </span>
          )}
        </div>
      </div>

      {error && (
        <Alert tone="critical" title="تعذر تحميل سجل الحضور">
          {error}
        </Alert>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="perf-kpi-head">
            <span className="kpi-label">نسبة الانضباط في الموعد</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Badge tone={compTone} dot={false}>
                {compTone === 'positive' ? 'ممتاز' : compTone === 'warning' ? 'متوسط' : 'منخفض'}
              </Badge>
              <span
                className="perf-info-tip"
                tabIndex={0}
                aria-label="توضيح عتبات نسبة الانضباط"
                title="ممتاز: 90% فأعلى · متوسط: 70% إلى 89% · منخفض: أقل من 70% (جلسات خارج الوردية مستثناة من الحساب)"
              >
                <Info size={13} aria-hidden="true" />
              </span>
            </div>
          </div>
          <div className="perf-kpi-inline">
            <span className="kpi-value tabular-nums" style={{ color: compColorVar }}>
              {kpis.onTimePercentage}%
            </span>
            <span className="kpi-meta tabular-nums">
              {kpis.onTimeCount} من أصل {kpis.countedForPunctuality ?? kpis.totalRecords}
            </span>
          </div>
          <KpiComparison
            current={kpis.onTimePercentage}
            previous={previousKpis?.onTimePercentage}
          />
          <div className="funnel-track">
            <div
              className="funnel-fill"
              style={{
                width: `${Math.max(0, Math.min(100, kpis.onTimePercentage))}%`,
                backgroundColor: compBarVar,
              }}
            />
          </div>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">إجمالي التأخير المحتسب</span>
          <span className="kpi-value tabular-nums">
            {formatDelayDuration(kpis.totalDelayMinutes)}
          </span>
          <KpiComparison
            current={kpis.totalDelayMinutes}
            previous={previousKpis?.totalDelayMinutes}
            invertGood
          />
          <span className="kpi-meta">مجموع التأخير المحتسب للخصومات</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">حالات التأخير المسجلة</span>
          <span
            className="kpi-value tabular-nums"
            style={{
              color: kpis.lateCount > 0 ? 'var(--stripe-critical-fg)' : 'var(--stripe-ink)',
            }}
          >
            {kpis.lateCount}
          </span>
          <KpiComparison
            current={kpis.lateCount}
            previous={previousKpis?.lateCount}
            invertGood
          />
          <span className="kpi-meta tabular-nums">
            تجاوزت السماح ({shiftConfig?.grace_period_minutes ?? 15} د)
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">تسجيلات أجهزة الشركة</span>
          <div className="perf-kpi-inline">
            <span className="kpi-value tabular-nums">{kpis.companyDeviceLogins}</span>
            <span className="kpi-meta tabular-nums">
              مقابل {kpis.nonCompanyCount} جهاز شخصي
            </span>
          </div>
          <KpiComparison
            current={kpis.companyDeviceLogins}
            previous={previousKpis?.companyDeviceLogins}
          />
          <span className="kpi-meta">الأجهزة المعتمدة لاحتساب الحضور</span>
        </div>
      </div>

      <PageModule
        title={`سجل الحضور — ${getPeriodLabel(range)}`}
        subtitle={
          resolvedRange.start && resolvedRange.end
            ? `${formatArabicDate(resolvedRange.start)} – ${formatArabicDate(resolvedRange.end)}`
            : undefined
        }
        headerAction={
          <div className="perf-attendance-filters">
            <div style={{ width: 170 }}>
              <Select
                value={selectedStatus}
                onChange={setSelectedStatus}
                aria-label="تصفية حسب حالة الالتزام"
                options={[
                  { value: 'all', label: 'الحالة: الكل' },
                  { value: 'on_time', label: 'في الموعد' },
                  { value: 'late', label: 'متأخر' },
                  { value: 'non_company_device', label: 'جهاز غير معتمد' },
                  { value: 'out_of_shift', label: 'خارج الوردية' },
                ]}
              />
            </div>

            <div style={{ width: 205 }}>
              <Select
                value={selectedUserId}
                onChange={setSelectedUserId}
                searchable
                options={userOptions}
                ariaLabel="تصفية حسب الموظف"
              />
            </div>

            {isAdmin && (
              <div style={{ width: 195 }}>
                <Select
                  value={selectedSupervisorId}
                  onChange={setSelectedSupervisorId}
                  options={supervisorOptions}
                  ariaLabel="تصفية حسب فريق المشرف"
                />
              </div>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                className="perf-clear-filters-btn"
                onClick={clearAllFilters}
              >
                مسح الفلاتر
              </button>
            )}
          </div>
        }
        noPadding
      >
        {loading ? (
          <div className="stripe-empty">جاري تحميل سجلات الحضور والانضباط...</div>
        ) : records.length === 0 ? (
          <div className="stripe-empty">
            لا توجد سجلات حضور خلال الفترة المحددة وفق الفلاتر الحالية.
          </div>
        ) : (
          <>
            <div className="perf-att-table-scroll">
              <table className="stripe-table perf-att-table">
                <thead className="perf-att-sticky-thead">
                  <tr>
                    <th>الموظف</th>
                    <th style={{ textAlign: 'center' }}>الحضور ← الانصراف</th>
                    <th>الجهاز</th>
                    <th style={{ textAlign: 'center' }}>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedByDate.map((group) => (
                    <FragmentGroup key={group.date} group={group} timezone={shiftTimezone} shift={shiftConfig} />
                  ))}
                </tbody>
              </table>
            </div>

            <div className="stripe-module-footer">
              <Pagination
                page={safePage}
                totalPages={totalPages}
                totalItems={records.length}
                pageSize={pageSize}
                pageSizeOptions={[25, 50, 100]}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
                loading={loading}
              />
            </div>
          </>
        )}
      </PageModule>
    </div>
  );
}

function FragmentGroup({
  group,
  timezone,
  shift,
}: {
  group: { date: string; headerLabel: string; items: AttendanceRecordItem[] };
  timezone: string;
  /** The hours of the company; other hours are shown with the employee. */
  shift: ShiftConfig | null;
}) {
  return (
    <>
      <tr className="perf-att-date-group-row">
        <th colSpan={4} scope="colgroup">
          <div className="perf-att-date-group-inner">
            <span>{group.headerLabel}</span>
            <span className="perf-att-date-count tabular-nums">{group.items.length}</span>
          </div>
        </th>
      </tr>
      {group.items.map((rec) => {
        const badge = getStatusBadgeMeta(rec.status);
        const StatusIcon = badge.icon;
        const statusLabel =
          rec.status === 'late' && rec.delay_minutes > 0
            ? `متأخر ${rec.delay_minutes} د`
            : badge.label;

        const durationMins =
          rec.session_duration_minutes ??
          computeSessionDurationMinutes(rec.check_in_time, rec.check_out_time);
        const durationLabel = formatHoursMinutesShort(durationMins);
        const extraNote = getNoteBeyondStatus(rec.status, rec.delay_minutes, rec.notes);
        const shortDev = formatShortDeviceName(rec.device_name);

        const missingReason = !rec.is_company_device
          ? 'تم تسجيل الدخول من جهاز شخصي غير معتمد للدوام الرسمي'
          : !rec.check_in_time
            ? 'لا يوجد وقت حضور مسجل لهذه الوردية'
            : !rec.check_out_time
              ? 'لم يُرصد نبض انصراف حتى الآن'
              : '';

        return (
          <tr key={rec.id}>
            <td>
              <div className="perf-rep-cell">
                <Avatar name={rec.user?.name || 'موظف'} size="sm" colorful />
                <div className="perf-rep-cell-info">
                  <bdi style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                    {rec.user?.name || 'موظف غير محدد'}
                  </bdi>
                  {rec.user?.role && rec.user.role !== 'sales_rep' && (
                    <span className="perf-rep-cell-role">{getRoleLabelAr(rec.user.role)}</span>
                  )}
                  {shift && (rec.shift_start_time !== shift.shift_start_time || rec.shift_end_time !== shift.shift_end_time) && (
                    <span className="perf-rep-cell-role">دوامه <bdi dir="ltr">{rec.shift_start_time}-{rec.shift_end_time}</bdi></span>
                  )}
                </div>
              </div>
            </td>

            <td style={{ textAlign: 'center' }}>
              {rec.check_in_time || rec.check_out_time ? (
                <div className="perf-att-time-cell">
                  <bdi className="perf-att-time-range tabular-nums" dir="ltr">
                    {rec.check_in_time ? formatTime24(rec.check_in_time, timezone) : '—'}
                    {' → '}
                    {rec.check_out_time ? formatTime24(rec.check_out_time, timezone) : '—'}
                  </bdi>
                  {durationLabel && (
                    <span className="perf-att-duration tabular-nums">{durationLabel}</span>
                  )}
                </div>
              ) : (
                <span className="perf-att-missing-time" title={missingReason}>
                  —
                </span>
              )}
            </td>

            <td>
              <span
                className={`perf-device-chip ${
                  rec.is_company_device ? 'is-company' : 'is-personal'
                }`}
                title={rec.device_name || 'جهاز غير معروف'}
              >
                <span>{rec.is_company_device ? 'شركة' : 'شخصي'}</span>
                <span aria-hidden="true">·</span>
                <bdi dir="ltr">{shortDev}</bdi>
              </span>
            </td>

            <td style={{ textAlign: 'center' }}>
              <div className="perf-att-status-cell">
                <Badge tone={badge.tone} icon={<StatusIcon size={13} />}>
                  {statusLabel}
                </Badge>
                {extraNote && (
                  <span className="perf-att-extra-note" title={extraNote}>
                    {extraNote}
                  </span>
                )}
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}
