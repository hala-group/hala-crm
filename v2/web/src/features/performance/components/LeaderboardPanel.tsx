import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, Info } from 'lucide-react';
import type { LeaderboardEntry } from '../../../core/api/performance.api';
import { formatMoney } from '../../../core/utils/format';
import {
  getRoleLabelAr,
  sortLeaderboardEntries,
} from '../../../core/utils/performance';
import {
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
} from '../../../ui';

export interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  loading: boolean;
}

export function LeaderboardPanel({ entries, loading }: LeaderboardPanelProps) {
  const navigate = useNavigate();

  const topFive = useMemo(
    () => sortLeaderboardEntries(entries, 'fair').slice(0, 5),
    [entries],
  );

  return (
    <PageModule
      title="ترتيب الفريق"
      headerAction={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => navigate('/performance/leaderboard')}
        >
          <span>عرض الترتيب الكامل</span>
          <ChevronLeft size={14} aria-hidden="true" />
        </Button>
      }
      noPadding
    >
      {loading ? (
        <div className="stripe-empty">جاري تحميل بيانات الأداء...</div>
      ) : topFive.length === 0 ? (
        <div className="stripe-empty">لا توجد بيانات ترتيب في هذه الفترة</div>
      ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell align="center" style={{ width: 52 }}>#</TableHeaderCell>
              <TableHeaderCell>الموظف</TableHeaderCell>
              <TableHeaderCell align="center">
                <span className="perf-th-with-info">
                  <span>معدل التحويل</span>
                  <span
                    className="perf-info-tip"
                    title="النسبة الظاهرة هي النسبة الخام، بينما يعتمد الترتيب على المقياس المعدّل بحجم العينة."
                    aria-label="توضيح الترتيب المعدّل بحجم العينة"
                  >
                    <Info size={13} aria-hidden="true" />
                  </span>
                </span>
              </TableHeaderCell>
              <TableHeaderCell align="center">الإيرادات</TableHeaderCell>
              <TableHeaderCell align="center">الطلبات</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {topFive.map((row, idx) => (
              <TableRow
                key={row.userId}
                clickable
                className="perf-clickable-row"
                onClick={() => navigate(`/performance/reps/${row.userId}`)}
              >
                <TableCell align="center">
                  <span className="perf-rank-pill tabular-nums">{idx + 1}</span>
                </TableCell>
                <TableCell>
                  <div className="perf-rep-cell">
                    <Avatar name={row.userName} size="sm" colorful />
                    <div className="perf-rep-cell-info">
                      <span style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}>
                        {row.userName}
                      </span>
                      {row.userRole && row.userRole !== 'sales_rep' && (
                        <span className="perf-rep-cell-role">
                          {getRoleLabelAr(row.userRole)}
                        </span>
                      )}
                    </div>
                  </div>
                </TableCell>
                <TableCell align="center">
                  <div className="perf-conv-cell">
                    <div className="perf-conv-main">
                      <span className="tabular-nums" dir="ltr" style={{ fontWeight: 600 }}>
                        {row.conversionRate}%
                      </span>
                      <span className="perf-sample-ratio tabular-nums" dir="ltr">
                        {row.leadsConverted} / {row.leadsAssigned}
                      </span>
                    </div>
                    {row.isSmallSample && (
                      <Badge tone="neutral" dot={false}>
                        عينة صغيرة
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell align="center">
                  <span
                    className="tabular-nums"
                    dir="ltr"
                    style={{ fontWeight: 600, color: 'var(--stripe-ink)' }}
                  >
                    {formatMoney(row.revenue)}
                  </span>
                </TableCell>
                <TableCell align="center">
                  <div className="perf-orders-hover-cell">
                    <span className="tabular-nums">{row.ordersCount}</span>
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
  );
}
