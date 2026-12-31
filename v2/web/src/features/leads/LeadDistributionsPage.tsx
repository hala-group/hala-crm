import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiErrorMessage } from '../../core/api/client';
import {
  cancelWaiting,
  getDistributions,
  transferNumbers,
  type Distribution,
  type DistributionEmployee,
} from '../../core/api/lead-distributions.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useDomains } from '../../core/context/DomainContext';
import { formatDateShort } from '../../core/utils/format';
import { contactOutcomeLabel } from '../../core/utils/leads';
import { isSupportRole } from '../../core/utils/permissions';
import {
  Alert,
  Badge,
  Button,
  Modal,
  PageModule,
  Pagination,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../ui';
import { DomainChip } from '../domains/DomainChip';
import { ConfirmActionModal } from '../settings/modals/ConfirmActionModal';
import { DistributionForm } from './components/DistributionForm';
import { DistributionNumbersModal } from './components/DistributionNumbersModal';

const PAGE_SIZE = 10;
const leftOf = ({ open, waiting }: DistributionEmployee) => open + waiting;

/** Lists of numbers that employees work through in batches. For administrators. */
export function LeadDistributionsPage() {
  const navigate = useNavigate();
  const { version, canWork } = useDomains();
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [lists, setLists] = useState<Distribution[] | null>(null);
  const [meta, setMeta] = useState({ total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [adding, setAdding] = useState(false);
  const [shown, setShown] = useState<Distribution | null>(null);
  const [cancelling, setCancelling] = useState<Distribution | null>(null);
  const [moving, setMoving] = useState<{ list: Distribution; from: DistributionEmployee } | null>(null);
  const [recipient, setRecipient] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const next = await getDistributions(page, PAGE_SIZE);
      setLists(next.data);
      setMeta(next.meta);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تحميل القوائم. تحقق من الاتصال ثم حاول مرة أخرى.'));
    }
  }, [page]);

  useEffect(() => void load(), [load, version]);
  useEffect(() => {
    getUsers().then(setUsers).catch(() => setUsers([]));
  }, []);

  const staff = useMemo(() => users.filter(({ role, is_active }) => is_active !== false && !isSupportRole(role)), [users]);

  const act = async (work: () => Promise<string>) => {
    setBusy(true);
    setActionError('');
    try {
      setDone(await work());
      setMoving(null);
      setCancelling(null);
      await load();
    } catch (err) {
      setActionError(apiErrorMessage(err, 'تعذر تنفيذ العملية. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
    }
  };

  if (adding)
    return (
      <DistributionForm
        users={staff}
        onClose={() => setAdding(false)}
        onStored={(count) => {
          setAdding(false);
          setDone(`وُزّع ${count} رقم، وظهرت أول دفعة للموظفين.`);
          if (page === 1) void load();
          else setPage(1);
        }}
      />
    );

  return (
    <div className="directory-page">
      <div className="dash-header">
        <h2 className="dash-title">توزيع الأرقام</h2>
        <div className="directory-actions">
          <Button size="sm" icon={<ArrowRight size={15} />} onClick={() => navigate('/leads')}>العملاء المحتملون</Button>
          <Button size="sm" variant="primary" icon={<Upload size={15} />} onClick={() => { setDone(''); setAdding(true); }}>
            رفع قائمة جديدة
          </Button>
        </div>
      </div>
      {done && <Alert tone="positive">{done}</Alert>}
      {error && <Alert tone="critical">{error}</Alert>}
      {!lists ? (
        !error && <div className="empty-box">جاري التحميل...</div>
      ) : lists.length === 0 ? (
        <div className="empty-box">لا توجد قوائم بعد. ارفع ملف Excel واختر الموظفين وحجم الدفعة.</div>
      ) : (
        lists.map((list) => {
          const waiting = list.employees.reduce((sum, employee) => sum + employee.waiting, 0);
          return (
            <PageModule
              key={list.id}
              title={list.name}
              subtitle={`${formatDateShort(list.created_at)} · ${list.batch_size} في الدفعة${list.created_by_name ? ` · ${list.created_by_name}` : ''}`}
              headerAction={
                <div className="directory-actions">
                  <DomainChip domainId={list.domain_id} />
                  <Button size="sm" onClick={() => setShown(list)}>الأرقام والنتائج</Button>
                  {waiting > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => { setActionError(''); setCancelling(list); }}>حذف المنتظر</Button>
                  )}
                </div>
              }
            >
              {Object.keys(list.outcomes).length > 0 && (
                <div className="distribution-outcomes">
                  {Object.entries(list.outcomes).sort(([, a], [, b]) => b - a).map(([outcome, count]) => (
                    <Badge key={outcome} dot={false}>{contactOutcomeLabel(outcome)}: {count}</Badge>
                  ))}
                </div>
              )}
              <Table>
                <TableHead>
                  <tr>
                    <TableHeaderCell>الموظف</TableHeaderCell>
                    <TableHeaderCell>تمت المتابعة</TableHeaderCell>
                    <TableHeaderCell>في الدفعة الحالية</TableHeaderCell>
                    <TableHeaderCell>لم يظهر بعد</TableHeaderCell>
                    <TableHeaderCell>خرج دون نتيجة</TableHeaderCell>
                    <TableHeaderCell />
                  </tr>
                </TableHead>
                <TableBody>
                  {list.employees.map((employee) => (
                    <TableRow key={employee.user_id ?? 'none'}>
                      <TableCell>{employee.name ?? 'بدون موظف'}</TableCell>
                      <TableCell>{employee.done}</TableCell>
                      <TableCell>{employee.open}</TableCell>
                      <TableCell>{employee.waiting}</TableCell>
                      <TableCell>{employee.dropped}</TableCell>
                      <TableCell>
                        {leftOf(employee) > 0 && (
                          <Button size="sm" variant="ghost" onClick={() => { setActionError(''); setRecipient(''); setMoving({ list, from: employee }); }}>
                            نقل المتبقي
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </PageModule>
          );
        })
      )}
      {meta.totalPages > 1 && (
        <Pagination page={page} pageSize={PAGE_SIZE} totalItems={meta.total} totalPages={meta.totalPages} onPageChange={setPage} />
      )}

      {shown && <DistributionNumbersModal list={shown} onClose={() => setShown(null)} />}
      <ConfirmActionModal
        open={cancelling !== null}
        title="حذف الأرقام المنتظرة"
        message={`ستُحذف نهائياً الأرقام التي لم تظهر بعد من قائمة «${cancelling?.name ?? ''}». الأرقام التي ظهرت للموظفين تبقى كما هي.${actionError ? ` ${actionError}` : ''}`}
        confirmText="حذف المنتظر"
        loading={busy}
        onClose={() => setCancelling(null)}
        onConfirm={() => act(async () => `حُذف ${(await cancelWaiting(cancelling!.id)).cancelled} رقم.`)}
      />
      {moving && (
        <Modal
          open
          onClose={() => setMoving(null)}
          title="نقل الأرقام المتبقية"
          subtitle={`${leftOf(moving.from)} رقم من ${moving.from.name ?? 'بدون موظف'}`}
          footer={
            <>
              <Button disabled={busy} onClick={() => setMoving(null)}>إلغاء</Button>
              <Button
                variant="primary"
                loading={busy}
                disabled={!recipient}
                onClick={() => act(async () => `نُقل ${(await transferNumbers(moving.list.id, moving.from.user_id, recipient)).moved} رقم.`)}
              >
                نقل
              </Button>
            </>
          }
        >
          {actionError && <Alert tone="critical">{actionError}</Alert>}
          <Select
            label="إلى"
            value={recipient}
            onChange={setRecipient}
            placeholder="اختر الموظف..."
            options={staff
              .filter((user) => user.id !== moving.from.user_id && canWork(user, moving.list.domain_id))
              .map(({ id, name }) => ({ value: id, label: name }))}
          />
        </Modal>
      )}
    </div>
  );
}
