import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import {
  getDashboardSummary,
  type DashboardFollowup,
  type DashboardSummaryPayload,
} from '../../core/api/dashboard.api';
import { useDomains } from '../../core/context/DomainContext';
import { formatDateShort, formatMoney, formatPhoneNumber } from '../../core/utils/format';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  PageModule,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  type BadgeTone,
} from '../../ui';

type FollowupTab = 'all' | 'renewal' | 'lead';

const FUNNEL_STAGES = [
  { keys: ['new', 'جديد'], label: 'جديد', color: '#0073E6' },
  { keys: ['contacted', 'متابعة'], label: 'متابعة', color: '#635BFF' },
  { keys: ['interested', 'مهتم'], label: 'مهتم', color: '#159E6E' },
  { keys: ['negotiation', 'تفاوض', 'مفاوضات'], label: 'تفاوض', color: '#D97706' },
];

function mapBadgeTone(statusType: string, statusLabel: string): BadgeTone {
  const s = (statusType || '').toLowerCase();
  const l = statusLabel || '';
  if (s === 'expired' || s === 'danger' || s === 'critical' || l.includes('منتهي')) return 'critical';
  if (s === 'warning' || s === 'pending' || s === 'negotiation' || l.includes('ينتهي') || l.includes('تفاوض')) {
    return 'warning';
  }
  if (s === 'active' || s === 'success' || s === 'interested' || l.includes('نشط') || l.includes('مهتم')) {
    return 'positive';
  }
  if (s === 'new' || s === 'info' || l === 'جديد') return 'info';
  return 'neutral';
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { version: domainVersion } = useDomains();
  const [data, setData] = useState<DashboardSummaryPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FollowupTab>('all');

  const loadSummary = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const summary = await getDashboardSummary();
      setData(summary);
    } catch {
      setError('تعذّر تحميل بيانات لوحة التحكم.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, domainVersion]);

  const kpis = data?.kpis;
  const followups = useMemo(() => data?.followups ?? [], [data]);

  const counts = useMemo(
    () => ({
      all: followups.length,
      renewal: followups.filter((f) => f.category === 'renewal').length,
      lead: followups.filter((f) => f.category === 'lead').length,
    }),
    [followups]
  );

  const filteredFollowups = useMemo<DashboardFollowup[]>(() => {
    if (activeTab === 'all') return followups;
    return followups.filter((f) => f.category === activeTab);
  }, [followups, activeTab]);

  const funnelStages = useMemo(() => {
    const raw = data?.funnel ?? {};
    const stageCounts = FUNNEL_STAGES.map((stage) =>
      stage.keys.reduce((sum, key) => sum + (raw[key] || 0), 0)
    );
    const total = stageCounts.reduce((a, b) => a + b, 0);

    return FUNNEL_STAGES.map((stage, i) => ({
      label: stage.label,
      color: stage.color,
      count: stageCounts[i],
      percentage: total > 0 ? Math.round((stageCounts[i] / total) * 100) : 0,
    }));
  }, [data]);

  const recentEvents = useMemo(
    () => (data?.recentActivity ?? []).slice(0, 5),
    [data]
  );

  if (isLoading && !data) {
    return (
      <div className="empty-box" style={{ paddingBlock: 72 }}>
        جاري تحميل البيانات...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div style={{ maxWidth: 480, margin: '48px auto' }}>
        <Alert tone="critical" title="خطأ في التحميل">
          <div>{error}</div>
          <div style={{ marginTop: 10 }}>
            <Button variant="secondary" size="sm" onClick={loadSummary}>
              إعادة المحاولة
            </Button>
          </div>
        </Alert>
      </div>
    );
  }

  const expiringCount = kpis?.expiringOrders ?? 0;

  return (
    <div>
      {/* Clean Page Header */}
      <div className="dash-header">
        <div>
          <h2 className="dash-title">نظرة عامة</h2>
          <p className="dash-subtitle">ملخص الأداء والمتابعات اليومية</p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={loadSummary}
          loading={isLoading}
          icon={<RefreshCw size={14} />}
        >
          تحديث
        </Button>
      </div>

      {/* 1. Calm 4-Card KPI Strip */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">خدمات تنتهي قريباً</span>
          <span className="kpi-value tabular-nums">{expiringCount}</span>
          <div className="kpi-meta">
            {expiringCount > 0 ? (
              <Badge tone="warning">تحتاج متابعة</Badge>
            ) : (
              <span>لا توجد حالات حرجة</span>
            )}
          </div>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">العملاء المحتملون</span>
          <span className="kpi-value tabular-nums">{kpis?.totalLeads ?? 0}</span>
          <div className="kpi-meta">إجمالي المسجلين في المسار</div>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">إجمالي الإيرادات</span>
          <span className="kpi-value tabular-nums ltr" style={{ textAlign: 'start' }}>
            {formatMoney(kpis?.totalRevenue ?? 0, true)}
          </span>
          <div className="kpi-meta">المبيعات المسجلة</div>
        </div>

        <div className="kpi-card">
          <span className="kpi-label">إجمالي الطلبات</span>
          <span className="kpi-value tabular-nums">{kpis?.totalOrders ?? 0}</span>
          <div className="kpi-meta">{kpis?.openOrders ?? 0} لم تكتمل بعد</div>
        </div>
      </div>

      {/* 2. Two-Column Stripe OverviewPage Layout */}
      <div className="overview-grid">
        {/* Primary Column: Follow-ups Table */}
        <PageModule
          title="متابعات اليوم"
          noPadding
          headerAction={
            <div className="segmented-tabs" role="tablist" aria-label="تصفية المتابعات">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'all'}
                className={`segmented-tab ${activeTab === 'all' ? 'active' : ''}`}
                onClick={() => setActiveTab('all')}
              >
                الكل ({counts.all})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'renewal'}
                className={`segmented-tab ${activeTab === 'renewal' ? 'active' : ''}`}
                onClick={() => setActiveTab('renewal')}
              >
                تجديد ({counts.renewal})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'lead'}
                className={`segmented-tab ${activeTab === 'lead' ? 'active' : ''}`}
                onClick={() => setActiveTab('lead')}
              >
                عميل محتمل ({counts.lead})
              </button>
            </div>
          }
        >
          {filteredFollowups.length === 0 ? (
            <div className="empty-box">لا توجد متابعات مستحقة حالياً</div>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>العميل</TableHeaderCell>
                  <TableHeaderCell>الحالة</TableHeaderCell>
                  <TableHeaderCell align="end">الهاتف</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {filteredFollowups.map((item) => (
                  <TableRow
                    key={item.id}
                    clickable={Boolean(item.orderId || item.leadId)}
                    onClick={() => {
                      if (item.orderId) navigate(`/orders/${item.orderId}`);
                      else if (item.leadId) navigate(`/leads?leadId=${item.leadId}`);
                    }}
                  >
                    <TableCell>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Avatar name={item.name} size="sm" colorful />
                        <span style={{ fontWeight: 500 }}>{item.name}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge tone={mapBadgeTone(item.statusType, item.statusLabel)}>
                        {item.statusLabel}
                      </Badge>
                    </TableCell>
                    <TableCell align="end">
                      <span
                        className="ltr tabular-nums"
                        style={{ color: 'var(--stripe-ink-secondary)', fontSize: 13 }}
                      >
                        {formatPhoneNumber(item.phone)}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </PageModule>

        {/* Secondary Column: Sales Funnel + Recent Activity */}
        <div className="overview-side">
          <PageModule title="قمع المبيعات" subtitle="توزيع العملاء حسب المرحلة">
            <div className="funnel-list">
              {funnelStages.map((stage) => (
                <div className="funnel-row" key={stage.label}>
                  <div className="funnel-row-head">
                    <span className="funnel-label">{stage.label}</span>
                    <span className="funnel-stat tabular-nums ltr">
                      {stage.count} · {stage.percentage}%
                    </span>
                  </div>
                  <div className="funnel-track">
                    <div
                      className="funnel-fill"
                      style={{
                        width: `${stage.percentage}%`,
                        minWidth: stage.count > 0 ? 4 : 0,
                        backgroundColor: stage.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </PageModule>

          <PageModule title="النشاط الأخير">
            {recentEvents.length === 0 ? (
              <div className="empty-box" style={{ paddingBlock: 16 }}>
                لا توجد أحداث حديثة
              </div>
            ) : (
              <div className="activity-list">
                {recentEvents.map((order) => (
                  <div className="activity-item" key={order.id}>
                    <div style={{ minWidth: 0 }}>
                      <div className="activity-title">
                        طلب #{order.order_number || order.id.slice(0, 8)}
                      </div>
                      <div className="activity-sub">
                        {order.customer?.name || 'عميل مسجل'}
                      </div>
                    </div>
                    <span className="activity-date tabular-nums">
                      {formatDateShort(order.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </PageModule>
        </div>
      </div>
    </div>
  );
}
