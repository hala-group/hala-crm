import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiErrorMessage } from '../../../core/api/client';
import { getDistributionNumbers, type Distribution, type DistributionNumber } from '../../../core/api/lead-distributions.api';
import { formatDateTimeShort, formatPhoneNumber } from '../../../core/utils/format';
import { QUEUE_STATUS } from '../../../core/utils/lead-distributions';
import { contactOutcomeLabel } from '../../../core/utils/leads';
import { Alert, Badge, Modal, Pagination, Select, Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../../ui';

const PAGE_SIZE = 25;

/** Every number of a list with what the employee wrote. */
export function DistributionNumbersModal({ list, onClose }: { list: Distribution; onClose: () => void }) {
  const [status, setStatus] = useState('done');
  const [userId, setUserId] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ data: DistributionNumber[]; meta: { total: number; totalPages: number } } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');
    getDistributionNumbers(list.id, { page, pageSize: PAGE_SIZE, status, user_id: userId })
      .then((next) => { if (!cancelled) setResult(next); })
      .catch((err) => { if (!cancelled) setError(apiErrorMessage(err, 'تعذر تحميل الأرقام. حاول مرة أخرى.')); });
    return () => { cancelled = true; };
  }, [list.id, page, status, userId]);

  return (
    <Modal open size="wide" onClose={onClose} title={list.name} subtitle="الأرقام وما كتبه الموظفون">
      <div className="directory-import">
        <div className="filter-modal-grid">
          <Select
            label="الحالة"
            value={status}
            onChange={(value) => { setStatus(value); setPage(1); }}
            options={[{ value: '', label: 'الكل' }, ...Object.entries(QUEUE_STATUS).map(([value, { label }]) => ({ value, label }))]}
          />
          <Select
            label="الموظف"
            value={userId}
            onChange={(value) => { setUserId(value); setPage(1); }}
            options={[
              { value: '', label: 'الكل' },
              ...list.employees.flatMap(({ user_id, name }) => (user_id ? { value: user_id, label: name ?? '' } : [])),
            ]}
          />
        </div>
        {error && <Alert tone="critical">{error}</Alert>}
        {!result ? (
          !error && <div className="empty-box">جاري التحميل...</div>
        ) : result.data.length === 0 ? (
          <div className="empty-box">لا توجد أرقام بهذه الحالة</div>
        ) : (
          <>
            <Table>
              <TableHead>
                <tr>
                  <TableHeaderCell>الرقم</TableHeaderCell>
                  <TableHeaderCell>الموظف</TableHeaderCell>
                  <TableHeaderCell>النتيجة</TableHeaderCell>
                  <TableHeaderCell>ما كتبه الموظف</TableHeaderCell>
                </tr>
              </TableHead>
              <TableBody>
                {result.data.map((item) => {
                  const phone = <bdi dir="ltr" className="tabular-nums">{formatPhoneNumber(item.phone)}</bdi>;
                  const state = QUEUE_STATUS[item.status];
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        {item.name && <div className="directory-name">{item.name}</div>}
                        {item.lead_id ? <Link to={`/leads?leadId=${item.lead_id}`}>{phone}</Link> : phone}
                      </TableCell>
                      <TableCell>{item.user_name ?? 'بدون موظف'}</TableCell>
                      <TableCell>
                        <Badge tone={state.tone}>{contactOutcomeLabel(item.outcome) || state.label}</Badge>
                        {item.finished_at && <div className="directory-hint">{formatDateTimeShort(item.finished_at)}</div>}
                      </TableCell>
                      <TableCell><div className="distribution-feedback" dir="auto">{item.feedback || '—'}</div></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              totalItems={result.meta.total}
              totalPages={result.meta.totalPages}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </Modal>
  );
}
