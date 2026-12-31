import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  getReportRecords,
  type ReportListFilter,
  type ReportRecord,
  type ReportRecordPage,
} from '../../core/api/service-reports.api';
import { formatArabicDate, formatMoney } from '../../core/utils/format';
import { getStageMeta } from '../../core/utils/leads';
import { getOrderStatusBadge, type OrderStatus } from '../../core/utils/orders-display';
import {
  Alert,
  Badge,
  Button,
  Modal,
  Pagination,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../ui';

const INTEREST_LABELS = { interested: '', not_interested: 'غير مهتم', ordered: 'طلبها' };

function ServiceNames({ services }: Pick<ReportRecord, 'services'>) {
  return (
    <>
      {services.map(({ id, name, status, quantity = 1 }, index) => {
        const note = status ? INTEREST_LABELS[status] : quantity > 1 ? `× ${quantity}` : '';
        return (
          <div key={`${id}-${index}`}>
            {name}
            {note && <span className="service-report-note"> ({note})</span>}
          </div>
        );
      })}
    </>
  );
}

export interface ReportListModalProps {
  title: string;
  /** The number that was pressed. */
  expected: number;
  filter: ReportListFilter;
  currency: string;
  exporting: boolean;
  onExport: () => void;
  onClose: () => void;
}

/** The leads or orders behind one number of the report. */
export function ReportListModal({ title, expected, filter, currency, exporting, onExport, onClose }: ReportListModalProps) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [result, setResult] = useState<ReportRecordPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getReportRecords(filter, page, pageSize)
      .then((next) => {
        if (!cancelled) setResult(next);
      })
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'تعذر تحميل القائمة. حاول مرة أخرى.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, page, pageSize]);

  const isOrders = filter.metric === 'orders';
  const withServices = filter.metric !== 'without_service';
  const records = result?.data ?? [];
  const total = result?.meta.total ?? expected;

  return (
    <Modal
      open
      size="wide"
      onClose={onClose}
      title={title}
      subtitle={`${isOrders ? 'عدد الطلبات' : 'عدد العملاء'}: ${total}`}
      footer={
        <Button variant="secondary" icon={<Download size={15} />} loading={exporting} disabled={!total} onClick={onExport}>
          تصدير القائمة Excel
        </Button>
      }
    >
      {error && <Alert tone="critical" title="تعذر عرض القائمة">{error}</Alert>}
      {result && total !== expected && (
        <Alert tone="info" title="تغيّرت البيانات بعد فتح التقرير">
          اضغط «تحديث» في التقرير لتظهر الأرقام الجديدة.
        </Alert>
      )}
      {!error && !records.length && (
        <div className="stripe-empty">{loading ? 'جاري تحميل القائمة...' : 'لا توجد سجلات'}</div>
      )}
      {records.length > 0 && (
        <>
          <Table>
            <TableHead>
              <tr>
                {isOrders && <TableHeaderCell>الطلب</TableHeaderCell>}
                <TableHeaderCell>العميل</TableHeaderCell>
                {withServices && <TableHeaderCell>{isOrders ? 'الخدمات' : 'الخدمة'}</TableHeaderCell>}
                {isOrders && <TableHeaderCell align="end">المبيعات</TableHeaderCell>}
                <TableHeaderCell>{isOrders ? 'الحالة' : 'المرحلة'}</TableHeaderCell>
                <TableHeaderCell>الموظف</TableHeaderCell>
                <TableHeaderCell>المصدر</TableHeaderCell>
                <TableHeaderCell>{isOrders ? 'تاريخ الطلب' : withServices ? 'تاريخ التسجيل' : 'آخر تواصل'}</TableHeaderCell>
              </tr>
            </TableHead>
            <TableBody>
              {records.map((record) => {
                const state = isOrders ? getOrderStatusBadge({ status: record.state as OrderStatus }) : getStageMeta(record.state);
                const href = isOrders ? `/orders/${record.order_id}` : `/leads?leadId=${record.lead_id}`;
                return (
                  <TableRow key={record.id}>
                    {isOrders && (
                      <TableCell>
                        <Link className="service-report-link" to={href} dir="ltr">{record.order_number}</Link>
                      </TableCell>
                    )}
                    <TableCell>
                      {isOrders ? record.customer_name : (
                        <Link className="service-report-link" to={href}>{record.customer_name}</Link>
                      )}
                      <div className="service-report-note tabular-nums"><bdi dir="ltr">{record.phone}</bdi></div>
                    </TableCell>
                    {withServices && <TableCell><ServiceNames services={record.services} /></TableCell>}
                    {isOrders && (
                      <TableCell align="end" className="tabular-nums">{formatMoney(record.amount, false, currency)}</TableCell>
                    )}
                    <TableCell><Badge tone={state.tone}>{state.label}</Badge></TableCell>
                    <TableCell>{record.employee ?? 'غير مُسند'}</TableCell>
                    <TableCell>{record.source ?? '—'}</TableCell>
                    <TableCell>{formatArabicDate(record.date)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Pagination
            page={page}
            totalPages={result?.meta.totalPages ?? 1}
            totalItems={total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
            loading={loading}
          />
        </>
      )}
    </Modal>
  );
}
