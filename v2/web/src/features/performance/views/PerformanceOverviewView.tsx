import { ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import type { LeaderboardEntry, PerformanceKpis } from '../../../core/api/performance.api';
import { formatMoney } from '../../../core/utils/format';
import { LeaderboardPanel } from '../components/LeaderboardPanel';
import { ServiceSalesCard } from '../components/ServiceSalesCard';
import { PerformanceTrendChart } from '../components/PerformanceTrendChart';
import { QualityKpisCard } from '../components/QualityKpisCard';

export interface PerformanceOverviewViewProps {
  kpis: PerformanceKpis | null;
  leaderboard: LeaderboardEntry[];
  loading: boolean;
}

function PeriodDelta({
  value,
  suffix = '%',
}: {
  value: number | null | undefined;
  suffix?: string;
}) {
  if (value === null || value === undefined) return null;
  const isUp = value >= 0;
  return (
    <span className={`perf-period-delta tabular-nums ${isUp ? 'is-up' : 'is-down'}`}>
      {isUp ? (
        <ArrowUpRight size={13} aria-hidden="true" />
      ) : (
        <ArrowDownRight size={13} aria-hidden="true" />
      )}
      <span dir="ltr">
        {isUp ? '+' : ''}
        {value}
        {suffix}
      </span>
      <span>عن الفترة السابقة</span>
    </span>
  );
}

export function PerformanceOverviewView({
  kpis,
  leaderboard,
  loading,
}: PerformanceOverviewViewProps) {
  const conversionRate = kpis?.conversionRate ?? 0;
  const totalRevenue = kpis?.totalRevenue ?? 0;
  const totalOrders = kpis?.totalOrders ?? 0;
  const totalLeads = kpis?.totalLeads ?? 0;
  const leadsConverted = kpis?.leadsConverted ?? 0;
  const uniqueCustomers = kpis?.uniqueCustomers ?? 0;
  const avgDeal = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const prev = kpis?.previousPeriod ?? null;

  return (
    <div className="perf-section-stack">
      <div className="kpi-grid perf-kpi-grid-3">
        <div className="kpi-card">
          <div className="perf-kpi-head">
            <span className="kpi-label">معدل التحويل</span>
            <span
              className="perf-info-tip"
              tabIndex={0}
              aria-label="توضيح مقياس العدالة لمعدل التحويل"
              title="الرقم الظاهر هو نسبة التحويل الفعلية (العملاء المحولون ÷ العملاء المعينون)، بينما يعتمد الترتيب على درجة العدالة المعدّلة بحجم العينة."
            >
              <Info size={14} aria-hidden="true" />
            </span>
          </div>
          <span className="kpi-value tabular-nums" dir="ltr" style={{ textAlign: 'start' }}>
            {loading && !kpis ? '...' : `${conversionRate}%`}
          </span>
          {prev && <PeriodDelta value={prev.conversionChangePct} />}
          <span className="kpi-meta tabular-nums">
            {leadsConverted} من {totalLeads} عميل محتمل
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">إجمالي الإيرادات</span>
          <span className="kpi-value tabular-nums" dir="ltr" style={{ textAlign: 'start' }}>
            {loading && !kpis ? '...' : formatMoney(totalRevenue)}
          </span>
          {prev && <PeriodDelta value={prev.revenueChangePct} />}
          <span className="kpi-meta tabular-nums">
            متوسط قيمة الطلب: <span dir="ltr">{formatMoney(avgDeal)}</span>
          </span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">الطلبات</span>
          <span className="kpi-value tabular-nums">
            {loading && !kpis ? '...' : totalOrders}
          </span>
          {prev && <PeriodDelta value={prev.ordersChangePct} />}
          <span className="kpi-meta tabular-nums">{uniqueCustomers} عميلاً فريداً</span>
        </div>
      </div>

      <PerformanceTrendChart
        title="التحويل والطلبات الأسبوعية"
        points={kpis?.weeklyTrends ?? []}
        valueSuffix="%"
        primaryLabel="معدل التحويل"
        secondaryLabel="الطلبات"
        primaryUnit="%"
        secondaryUnit="طلب"
        mode="bar-line"
        rtlTimeAxis
        inlineLegend
      />

      <div className="overview-grid">
        <LeaderboardPanel entries={leaderboard} loading={loading} />

        <div className="overview-side">
          <ServiceSalesCard services={kpis?.serviceSales ?? []} />
          <QualityKpisCard kpis={kpis?.qualityKpis ?? []} />
        </div>
      </div>
    </div>
  );
}
