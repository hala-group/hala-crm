import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown, Award, ChevronLeft, Info, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../../../core/api/performance.api';
import { formatMoney } from '../../../core/utils/format';
import {
  filterLeaderboardEntries,
  getRoleLabelAr,
} from '../../../core/utils/performance';
import {
  Avatar,
  Badge,
  PageModule,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../../ui';

export interface TeamLeaderboardViewProps {
  leaderboard: LeaderboardEntry[];
  loading: boolean;
}

type SortKey = 'fair' | 'conversion' | 'revenue' | 'orders' | 'customers';

export function TeamLeaderboardView({ leaderboard, loading }: TeamLeaderboardViewProps) {
  const navigate = useNavigate();
  const [sortKey, setSortKey] = useState<SortKey>('fair');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [department, setDepartment] = useState<string>('all');

  const departments = useMemo(() => {
    const set = new Set<string>();
    leaderboard.forEach((e) => {
      if (e.department) set.add(e.department);
    });
    return [
      { value: 'all', label: 'جميع الأقسام' },
      ...Array.from(set).map((d) => ({ value: d, label: d })),
    ];
  }, [leaderboard]);

  const sortedAll = useMemo(() => {
    const list = filterLeaderboardEntries(leaderboard, { department });
    list.sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case 'conversion':
          diff = a.conversionRate - b.conversionRate;
          break;
        case 'revenue':
          diff = a.revenue - b.revenue;
          break;
        case 'orders':
          diff = a.ordersCount - b.ordersCount;
          break;
        case 'customers':
          diff = a.uniqueCustomers - b.uniqueCustomers;
          break;
        case 'fair':
        default:
          diff =
            (a.fairScore ?? a.conversionRate) - (b.fairScore ?? b.conversionRate) ||
            a.leadsConverted - b.leadsConverted ||
            a.revenue - b.revenue;
          break;
      }
      return sortDir === 'desc' ? -diff : diff;
    });
    return list;
  }, [leaderboard, department, sortKey, sortDir]);

  const podium = useMemo(() => sortedAll.slice(0, 3), [sortedAll]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown size={13} className="perf-sort-idle" aria-hidden="true" />;
    return sortDir === 'desc' ? (
      <ArrowDown size={13} aria-hidden="true" />
    ) : (
      <ArrowUp size={13} aria-hidden="true" />
    );
  };

  return (
    <div className="perf-section-stack">
      <div className="perf-section-toolbar">
        <div>
          <h2 className="stripe-module-title" style={{ fontSize: 17 }}>
            لوحة الصدارة والتكريم
          </h2>
          <p className="stripe-module-subtitle">
            الترتيب الافتراضي يعتمد على درجة العدالة المعدّلة بحجم العينة، ويمكنك الفرز بالنقر على رؤوس الأعمدة
          </p>
        </div>

        {departments.length > 2 && (
          <div style={{ width: 200 }}>
            <Select
              value={department}
              onChange={setDepartment}
              options={departments}
              aria-label="تصفية حسب القسم"
            />
          </div>
        )}
      </div>

      {loading && leaderboard.length === 0 ? (
        <PageModule>
          <div className="stripe-empty">جاري تحميل لوحة الصدارة...</div>
        </PageModule>
      ) : podium.length === 0 ? (
        <PageModule>
          <div className="stripe-empty">لا توجد بيانات موظفين متاحة في هذه الفترة</div>
        </PageModule>
      ) : (
        <div className="perf-podium-grid">
          {podium.map((rep, idx) => {
            const rankNum = idx + 1;
            const rankBadgeLabel =
              rankNum === 1 ? 'المركز الأول' : rankNum === 2 ? 'المركز الثاني' : 'المركز الثالث';
            const orderClass =
              rankNum === 1 ? 'is-first' : rankNum === 2 ? 'is-second' : 'is-third';

            return (
              <div
                key={rep.userId}
                role="button"
                tabIndex={0}
                className={`perf-podium-card ${orderClass}`}
                onClick={() => navigate(`/performance/reps/${rep.userId}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/performance/reps/${rep.userId}`);
                  }
                }}
              >
                <div className="perf-podium-badge-row">
                  <Badge
                    tone={rankNum === 1 ? 'warning' : 'neutral'}
                    dot={false}
                    icon={rankNum === 1 ? <Trophy size={13} /> : <Award size={13} />}
                  >
                    {rankBadgeLabel}
                  </Badge>
                  {rep.isSmallSample && (
                    <Badge tone="neutral" dot={false}>
                      عينة صغيرة
                    </Badge>
                  )}
                </div>

                <div className="perf-podium-profile">
                  <Avatar name={rep.userName} size="md" />
                  <h3 className="perf-podium-name">{rep.userName}</h3>
                  {rep.userRole && rep.userRole !== 'sales_rep' && (
                    <span className="perf-podium-role">{getRoleLabelAr(rep.userRole)}</span>
                  )}
                </div>

                <div className="perf-podium-hero-metric">
                  <span className="perf-podium-hero-label">معدل التحويل</span>
                  <span className="perf-podium-hero-value is-positive tabular-nums" dir="ltr">
                    {rep.conversionRate}%
                  </span>
                  <span className="perf-sample-ratio tabular-nums" dir="ltr">
                    {rep.leadsConverted} / {rep.leadsAssigned}
                  </span>
                </div>

                <div className="perf-podium-submetrics">
                  <div className="perf-podium-chip">
                    <span className="perf-podium-chip-label">الإيرادات</span>
                    <span className="perf-podium-chip-val tabular-nums" dir="ltr">
                      {formatMoney(rep.revenue)}
                    </span>
                  </div>
                  <div className="perf-podium-chip">
                    <span className="perf-podium-chip-label">الطلبات</span>
                    <span className="perf-podium-chip-val tabular-nums">{rep.ordersCount}</span>
                  </div>
                  <div className="perf-podium-chip">
                    <span className="perf-podium-chip-label">العملاء</span>
                    <span className="perf-podium-chip-val tabular-nums">{rep.uniqueCustomers}</span>
                  </div>
                </div>

                <div className="perf-podium-cta">
                  <span>عرض تفاصيل الأداء</span>
                  <ChevronLeft size={14} aria-hidden="true" />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <PageModule title="الترتيب التفصيلي للفريق" noPadding>
        {sortedAll.length === 0 ? (
          <div className="stripe-empty">لا يوجد موظفون مطابقون للفترة المحددة</div>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <TableHeaderCell align="center" style={{ width: 64 }}>
                  <button
                    type="button"
                    className={`perf-th-sort-btn ${sortKey === 'fair' ? 'active' : ''}`}
                    onClick={() => toggleSort('fair')}
                    title="الترتيب المعدّل بحجم العينة (Wilson)"
                  >
                    <span>#</span>
                    {renderSortIcon('fair')}
                  </button>
                </TableHeaderCell>
                <TableHeaderCell>الموظف</TableHeaderCell>
                <TableHeaderCell align="center">
                  <div className="perf-th-with-info">
                    <button
                      type="button"
                      className={`perf-th-sort-btn ${sortKey === 'conversion' ? 'active' : ''}`}
                      onClick={() => toggleSort('conversion')}
                    >
                      <span>معدل التحويل</span>
                      {renderSortIcon('conversion')}
                    </button>
                    <span
                      className="perf-info-tip"
                      title="النسبة الظاهرة هي النسبة الخام، بينما الترتيب الافتراضي يعتمد على المقياس المعدّل بحجم العينة."
                      aria-label="توضيح الترتيب المعدّل"
                    >
                      <Info size={13} aria-hidden="true" />
                    </span>
                  </div>
                </TableHeaderCell>
                <TableHeaderCell align="center">
                  <button
                    type="button"
                    className={`perf-th-sort-btn ${sortKey === 'revenue' ? 'active' : ''}`}
                    onClick={() => toggleSort('revenue')}
                  >
                    <span>الإيرادات</span>
                    {renderSortIcon('revenue')}
                  </button>
                </TableHeaderCell>
                <TableHeaderCell align="center">
                  <button
                    type="button"
                    className={`perf-th-sort-btn ${sortKey === 'orders' ? 'active' : ''}`}
                    onClick={() => toggleSort('orders')}
                  >
                    <span>الطلبات</span>
                    {renderSortIcon('orders')}
                  </button>
                </TableHeaderCell>
                <TableHeaderCell align="center">
                  <button
                    type="button"
                    className={`perf-th-sort-btn ${sortKey === 'customers' ? 'active' : ''}`}
                    onClick={() => toggleSort('customers')}
                  >
                    <span>العملاء الفريدون</span>
                    {renderSortIcon('customers')}
                  </button>
                </TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {sortedAll.map((emp, idx) => (
                <TableRow
                  key={emp.userId}
                  clickable
                  className="perf-clickable-row"
                  onClick={() => navigate(`/performance/reps/${emp.userId}`)}
                >
                  <TableCell align="center">
                    <span className="perf-rank-pill tabular-nums">{idx + 1}</span>
                  </TableCell>
                  <TableCell>
                    <div className="perf-rep-cell">
                      <Avatar name={emp.userName} size="sm" colorful />
                      <div className="perf-rep-cell-info">
                        <span style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                          {emp.userName}
                        </span>
                        {emp.userRole && emp.userRole !== 'sales_rep' && (
                          <span className="perf-rep-cell-role">
                            {getRoleLabelAr(emp.userRole)}
                          </span>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell align="center">
                    <div className="perf-conv-cell">
                      <div className="perf-conv-main">
                        <span className="tabular-nums" dir="ltr" style={{ fontWeight: 600 }}>
                          {emp.conversionRate}%
                        </span>
                        <span className="perf-sample-ratio tabular-nums" dir="ltr">
                          {emp.leadsConverted} / {emp.leadsAssigned}
                        </span>
                      </div>
                      {emp.isSmallSample && (
                        <Badge tone="neutral" dot={false}>
                          عينة صغيرة
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums" dir="ltr" style={{ fontWeight: 600 }}>
                      {formatMoney(emp.revenue)}
                    </span>
                  </TableCell>
                  <TableCell align="center">
                    <span className="tabular-nums">{emp.ordersCount}</span>
                  </TableCell>
                  <TableCell align="center">
                    <div className="perf-orders-hover-cell">
                      <span className="tabular-nums">{emp.uniqueCustomers}</span>
                      <ChevronLeft
                        size={15}
                        className="perf-row-hover-chevron"
                        aria-hidden="true"
                      />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </PageModule>
    </div>
  );
}
