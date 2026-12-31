import { useMemo } from 'react';
import { Award, TrendingDown, TrendingUp } from 'lucide-react';
import type { PerformanceKpis } from '../../../core/api/performance.api';
import {
  Alert,
  Badge,
  PageModule,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../ui';
import { PerformanceTrendChart } from '../components/PerformanceTrendChart';

export interface LeadSourcesViewProps {
  kpis: PerformanceKpis | null;
  loading: boolean;
}

export function LeadSourcesView({ kpis, loading }: LeadSourcesViewProps) {
  const sortedSources = useMemo(() => {
    const list = kpis?.companyLeadSources ?? [];
    return [...list].sort((a, b) => b.conversionRate - a.conversionRate);
  }, [kpis]);

  const bestChannel = useMemo(() => {
    if (sortedSources.length === 0) return null;
    return sortedSources.find((s) => s.isBestPerforming) ?? sortedSources[0];
  }, [sortedSources]);

  const channelTrends = kpis?.channelTrendPoints ?? [];
  const insights = kpis?.actionableInsights ?? [];

  if (loading && !kpis) {
    return (
      <PageModule title="مقارنة وتحليل قنوات الاستقطاب">
        <div className="stripe-empty">جاري تحميل بيانات القنوات...</div>
      </PageModule>
    );
  }

  return (
    <div className="perf-section-stack">
      {bestChannel && (
        <div className="perf-best-channel-card">
          <div className="perf-best-channel-info">
            <div className="perf-best-channel-icon" aria-hidden="true">
              <Award size={24} />
            </div>
            <div>
              <div className="perf-best-channel-badges">
                <Badge tone="positive" dot={false}>
                  القناة الأعلى كفاءة وتحويلاً
                </Badge>
                <span className="perf-muted-meta tabular-nums">
                  حصة السوق: {bestChannel.marketSharePercentage}%
                </span>
              </div>
              <h2 className="perf-best-channel-title">{bestChannel.sourceLabel}</h2>
              <p className="stripe-module-subtitle">
                تحقق أعلى معدل تحويل على مستوى المنظومة بمتوسط قيمة صفقة{' '}
                <strong dir="ltr">{bestChannel.avgDealValueFormatted}</strong>.
              </p>
            </div>
          </div>

          <div className="perf-best-channel-stats">
            <div className="perf-best-stat">
              <span className="perf-best-stat-label">معدل التحويل</span>
              <strong className="perf-best-stat-value is-positive tabular-nums" dir="ltr">
                {bestChannel.conversionRateFormatted}
              </strong>
              <span className="perf-best-stat-sub tabular-nums">{bestChannel.trendChange}</span>
            </div>
            <div className="perf-best-divider" />
            <div className="perf-best-stat">
              <span className="perf-best-stat-label">إجمالي الإيرادات</span>
              <strong className="perf-best-stat-value tabular-nums" dir="ltr">
                {bestChannel.totalRevenueFormatted}
              </strong>
              <span className="perf-best-stat-sub tabular-nums">
                {bestChannel.leadsConverted} عميل محول
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="perf-two-col">
        <PageModule title="معدل التحويل حسب القناة (تنازلياً)" subtitle="مرتبة حسب الكفاءة">
          {sortedSources.length === 0 ? (
            <div className="stripe-empty" style={{ paddingBlock: 24 }}>
              لا توجد بيانات تفصيلية للقنوات في هذه الفترة
            </div>
          ) : (
            <div className="funnel-list">
              {sortedSources.map((ch) => (
                <div key={ch.sourceType} className="funnel-row">
                  <div className="funnel-row-head">
                    <span className="funnel-label">{ch.sourceLabel}</span>
                    <span className="funnel-stat tabular-nums" dir="ltr">
                      {ch.conversionRateFormatted} ({ch.leadsConverted} / {ch.leadsReceived})
                    </span>
                  </div>
                  <div className="funnel-track">
                    <div
                      className="funnel-fill"
                      style={{
                        width: `${Math.max(0, Math.min(100, ch.conversionRate))}%`,
                        backgroundColor:
                          ch.conversionRate >= 45
                            ? 'var(--stripe-positive-dot)'
                            : ch.conversionRate >= 25
                              ? 'var(--stripe-brand)'
                              : 'var(--stripe-critical-dot)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </PageModule>

        <PerformanceTrendChart
          title="تطور قنوات الاستقطاب عبر الزمن"
          subtitle="مقارنة تطور أداء القنوات الواردة مقابل الاتصال البارد"
          points={channelTrends}
          valueSuffix="%"
          primaryLabel="القنوات الواردة (%)"
          secondaryLabel="الاتصال البارد (%)"
        />
      </div>

      <PageModule
        title="الجدول المقارن الشامل لمصادر العملاء"
        subtitle="مؤشرات الإيرادات ومتوسط الصفقات"
        noPadding
      >
        {sortedSources.length === 0 ? (
          <div className="stripe-empty">لا توجد مصادر مسجلة للفترة المحددة</div>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>القناة / المصدر</TableHeaderCell>
                <TableHeaderCell align="center">العملاء المستلمون</TableHeaderCell>
                <TableHeaderCell align="center">العملاء المحولون</TableHeaderCell>
                <TableHeaderCell align="center">معدل التحويل</TableHeaderCell>
                <TableHeaderCell align="center">متوسط قيمة الصفقة</TableHeaderCell>
                <TableHeaderCell align="center">إجمالي الإيرادات</TableHeaderCell>
                <TableHeaderCell align="center">اتجاه النمو</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {sortedSources.map((src) => (
                <TableRow key={src.sourceType}>
                  <TableCell>
                    <div style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                      {src.sourceLabel}
                    </div>
                    <div className="perf-rep-cell-role tabular-nums">
                      حصة السوق: {src.marketSharePercentage}%
                    </div>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums">{src.leadsReceived} عميل</span>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums" style={{ fontWeight: 600 }}>
                      {src.leadsConverted} عميل
                    </span>
                  </TableCell>
                  <TableCell align="center">
                    <Badge
                      tone={
                        src.conversionRate >= 45
                          ? 'positive'
                          : src.conversionRate >= 30
                            ? 'info'
                            : 'critical'
                      }
                      dot={false}
                    >
                      <span className="tabular-nums" dir="ltr">
                        {src.conversionRateFormatted}
                      </span>
                    </Badge>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums" dir="ltr">
                      {src.avgDealValueFormatted}
                    </span>
                  </TableCell>
                  <TableCell align="center">
                    <span
                      className="tabular-nums"
                      dir="ltr"
                      style={{ fontWeight: 600, color: 'var(--brand-navy)' }}
                    >
                      {src.totalRevenueFormatted}
                    </span>
                  </TableCell>
                  <TableCell align="center">
                    <span
                      className={`perf-trend-inline tabular-nums ${
                        src.trendDirection === 'up' ? 'is-up' : 'is-down'
                      }`}
                    >
                      {src.trendDirection === 'up' ? (
                        <TrendingUp size={14} aria-hidden="true" />
                      ) : (
                        <TrendingDown size={14} aria-hidden="true" />
                      )}
                      <span dir="ltr">{src.trendChange}</span>
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </PageModule>

      {insights.length > 0 && (
        <div className="perf-insights-grid">
          {insights.map((ins) => (
            <Alert
              key={ins.id}
              tone={
                ins.type === 'opportunity'
                  ? 'positive'
                  : ins.type === 'warning'
                    ? 'warning'
                    : 'info'
              }
              title={ins.badge}
            >
              {ins.text}
            </Alert>
          ))}
        </div>
      )}
    </div>
  );
}
