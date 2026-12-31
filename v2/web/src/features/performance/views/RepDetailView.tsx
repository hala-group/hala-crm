import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, Calendar, Trophy } from 'lucide-react';
import type { LeaderboardEntry, TrendPoint } from '../../../core/api/performance.api';
import { formatMoney } from '../../../core/utils/format';
import { getRoleLabelAr } from '../../../core/utils/performance';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Modal,
  PageModule,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../ui';
import { PerformanceTrendChart } from '../components/PerformanceTrendChart';

export interface RepDetailViewProps {
  leaderboard: LeaderboardEntry[];
  loading: boolean;
}

export function RepDetailView({ leaderboard, loading }: RepDetailViewProps) {
  const { repId } = useParams<{ repId: string }>();
  const navigate = useNavigate();

  const [trendPeriod, setTrendPeriod] = useState<'weekly' | 'monthly'>('weekly');
  const [trainingModalOpen, setTrainingModalOpen] = useState(false);

  const rep = useMemo(
    () => leaderboard.find((e) => e.userId === repId) ?? null,
    [leaderboard, repId],
  );

  const trendPoints = useMemo<TrendPoint[]>(() => {
    if (!rep) return [];
    const src = trendPeriod === 'weekly' ? rep.trendWeekly : rep.trendMonthly;
    return src.map((pt) => ({
      label: pt.label,
      value: pt.conversionRate,
      secondaryValue: pt.orders,
    }));
  }, [rep, trendPeriod]);

  const totalReceivedLeads = useMemo(() => {
    if (!rep) return 0;
    return rep.sourcesBreakdown.reduce((acc, s) => acc + s.leadsReceived, 0);
  }, [rep]);

  if (loading && leaderboard.length === 0) {
    return (
      <PageModule>
        <div className="stripe-empty">جاري تحميل بيانات الموظف...</div>
      </PageModule>
    );
  }

  if (!rep) {
    return (
      <PageModule>
        <div className="stripe-empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 15, color: 'var(--stripe-ink)' }}>
            لم يتم العثور على الموظف
          </div>
          <div className="stripe-module-subtitle">الموظف المطلوب غير موجود في بيانات هذه الفترة.</div>
          <Button variant="primary" onClick={() => navigate('/performance')}>
            العودة للوحة الأداء
          </Button>
        </div>
      </PageModule>
    );
  }

  return (
    <div className="perf-section-stack">
      <div className="perf-rep-backbar">
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowRight size={15} />}
          onClick={() => navigate('/performance')}
        >
          العودة للترتيب العام
        </Button>
        <span className="perf-muted-meta tabular-nums" dir="ltr">
          ID: {rep.userId}
        </span>
      </div>

      <div className="perf-rep-hero-card">
        <div className="perf-rep-hero-profile">
          <Avatar name={rep.userName} size="md" />
          <div>
            <div className="perf-rep-cell-name">
              <h2 className="dash-title">{rep.userName}</h2>
              {rep.isTopPerformer && (
                <Badge tone="warning" dot={false} icon={<Trophy size={12} />}>
                  المتصدر
                </Badge>
              )}
            </div>
            <div className="perf-rep-hero-meta">
              <span>{getRoleLabelAr(rep.userRole)}</span>
              <span>•</span>
              <span>{rep.department}</span>
              <span>•</span>
              <span>مدة الخدمة: {rep.tenureLabel}</span>
            </div>
          </div>
        </div>

        <div className="perf-rep-hero-stats">
          <div className="perf-rep-hero-stat">
            <span className="perf-best-stat-label">معدل التحويل (المعيار الأساسي)</span>
            <strong className="perf-best-stat-value is-positive tabular-nums" dir="ltr">
              {rep.conversionRate}%
            </strong>
          </div>
          <div className="perf-best-divider" />
          <div className="perf-rep-hero-stat">
            <span className="perf-best-stat-label">سياق جودة العملاء</span>
            <span className="perf-source-chip">
              المصدر الأبرز: {rep.dominantSource} ({rep.dominantSourcePercentage}%)
            </span>
          </div>
        </div>
      </div>

      {rep.needsSupportAlert && (
        <Alert
          tone="warning"
          title="تنبيه متابعة وتأهيل: الموظف قد يحتاج دعم أو تدريب إضافي"
        >
          <div className="perf-support-alert-row">
            <div>
              {rep.supportAlertReason ||
                'معدل التحويل أقل من المتوسط خلال الفترة الحالية، يرجى مراجعة جودة القنوات المستلمة.'}
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<Calendar size={14} />}
              onClick={() => setTrainingModalOpen(true)}
            >
              جدولة جلسة تدريب ودعم
            </Button>
          </div>
        </Alert>
      )}

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="perf-kpi-head">
            <span className="kpi-label">معدل التحويل الفردي</span>
            <Badge tone="positive" dot={false}>
              المعيار الأول
            </Badge>
          </div>
          <span className="kpi-value tabular-nums" dir="ltr" style={{ textAlign: 'start' }}>
            {rep.conversionRate}%
          </span>
          <span className="kpi-meta tabular-nums">الترتيب الحالي: #{rep.rank}</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">الإيرادات المحققة</span>
          <span className="kpi-value tabular-nums" dir="ltr" style={{ textAlign: 'start' }}>
            {formatMoney(rep.revenue)}
          </span>
          <span className="kpi-meta">من إجمالي مبيعات الفريق</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">عدد الطلبات المنفذة</span>
          <span className="kpi-value tabular-nums">{rep.ordersCount} طلب</span>
          <span className="kpi-meta">خلال الفترة المحددة</span>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">العملاء الفريدون</span>
          <span className="kpi-value tabular-nums">{rep.uniqueCustomers} عميل</span>
          <span className="kpi-meta">عملاء اشتروا منه</span>
        </div>
      </div>

      <PerformanceTrendChart
        title={`مؤشر التحويل (${trendPeriod === 'weekly' ? 'أسبوعياً' : 'شهرياً'})`}
        subtitle="متابعة نسبة التحويل والطلبات المنفذة للموظف"
        points={trendPoints}
        valueSuffix="%"
        primaryLabel="معدل التحويل (%)"
        secondaryLabel="عدد الطلبات"
        headerAction={
          <div className="segmented-tabs" role="group" aria-label="فترة تطور الموظف">
            <button
              type="button"
              className={`segmented-tab ${trendPeriod === 'weekly' ? 'active' : ''}`}
              onClick={() => setTrendPeriod('weekly')}
            >
              أسبوعي
            </button>
            <button
              type="button"
              className={`segmented-tab ${trendPeriod === 'monthly' ? 'active' : ''}`}
              onClick={() => setTrendPeriod('monthly')}
            >
              شهري
            </button>
          </div>
        }
      />

      <PageModule
        title="تحليل مصادر العملاء للموظف"
        subtitle="تحديد أداء الموظف حسب كل قناة لتشخيص جودة القناة مقابل المهارة"
        headerAction={
          <Badge tone="neutral" dot={false}>
            إجمالي العملاء المستلمين: {totalReceivedLeads}
          </Badge>
        }
        noPadding
      >
        {rep.sourcesBreakdown.length === 0 ? (
          <div className="stripe-empty">لا توجد بيانات تفصيلية لمصادر هذا الموظف</div>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell>القناة / المصدر</TableHeaderCell>
                <TableHeaderCell align="center">العملاء المستلمون</TableHeaderCell>
                <TableHeaderCell align="center">العملاء المحولون</TableHeaderCell>
                <TableHeaderCell align="center">معدل التحويل</TableHeaderCell>
                <TableHeaderCell align="center">الإيرادات الناتجة</TableHeaderCell>
                <TableHeaderCell align="center">مستوى الأداء</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {rep.sourcesBreakdown.map((src) => (
                <TableRow key={src.sourceType}>
                  <TableCell>
                    <span style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                      {src.sourceLabel}
                    </span>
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
                    <div className="perf-inline-bar-cell">
                      <span className="tabular-nums" dir="ltr" style={{ fontWeight: 600 }}>
                        {src.conversionRateFormatted}
                      </span>
                      <div className="funnel-track" style={{ width: 76 }}>
                        <div
                          className="funnel-fill"
                          style={{
                            width: `${Math.max(0, Math.min(100, src.conversionRate))}%`,
                            backgroundColor:
                              src.conversionRate >= 40
                                ? 'var(--stripe-positive-dot)'
                                : src.conversionRate >= 25
                                  ? 'var(--stripe-brand)'
                                  : 'var(--stripe-warning-dot)',
                          }}
                        />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums" dir="ltr" style={{ fontWeight: 600 }}>
                      {src.revenueFormatted}
                    </span>
                  </TableCell>
                  <TableCell align="center">
                    <Badge
                      tone={
                        src.conversionRate >= 45
                          ? 'positive'
                          : src.conversionRate >= 30
                            ? 'info'
                            : 'warning'
                      }
                      dot={false}
                    >
                      {src.conversionRate >= 45
                        ? 'ممتاز'
                        : src.conversionRate >= 30
                          ? 'جيد'
                          : 'قناة صعبة'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </PageModule>

      <Modal
        open={trainingModalOpen}
        onClose={() => setTrainingModalOpen(false)}
        title="جدولة جلسة دعم مهني وتدريب"
        footer={
          <Button variant="primary" onClick={() => setTrainingModalOpen(false)}>
            حسناً
          </Button>
        }
      >
        <p style={{ margin: 0, lineHeight: 1.7 }}>
          تم تسجيل طلب جدولة جلسة تدريب ودعم مهني للموظف <strong>{rep.userName}</strong> ضمن
          جدول المتابعة الإشرافية.
        </p>
      </Modal>
    </div>
  );
}
