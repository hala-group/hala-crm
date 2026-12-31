import { useEffect, useState } from 'react';
import { Link2, Mail, MailOpen, RotateCw, SquarePen } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { getEmails, getWaitingEmails, type EmailCustomer, type EmailItem, type WaitingEmail } from '../../core/api/emails.api';
import { useAuth } from '../../core/context/AuthContext';
import { useDomains } from '../../core/context/DomainContext';
import { isAdminRole, isSupervisorRole } from '../../core/utils/permissions';
import { Alert, Button, Modal, PageModule, Pagination } from '../../ui';
import { CustomerEmailsModal } from './CustomerEmailsModal';
import { CustomerPicker } from './CustomerPicker';
import { EmailMessageCard } from './EmailMessageCard';
import { LinkEmailModal } from './LinkEmailModal';

type Tab = 'linked' | 'waiting';

/** E-mail that customers sent, and what still belongs to nobody. */
export function EmailsPage() {
  const { user } = useAuth();
  const { version } = useDomains();
  const canLink = isAdminRole(user?.role) || isSupervisorRole(user?.role);
  const [tab, setTab] = useState<Tab>('linked');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [result, setResult] = useState<{ tab: Tab; data: (EmailItem | WaitingEmail)[]; total: number; totalPages: number } | null>(null);
  const [waitingCount, setWaitingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [linking, setLinking] = useState<WaitingEmail | null>(null);
  const [opened, setOpened] = useState<{ id: string; name: string; isNew?: boolean } | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<EmailCustomer | null>(null);

  useEffect(() => setPage(1), [version]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    (tab === 'linked' ? getEmails(page, pageSize) : getWaitingEmails(page, pageSize))
      .then(({ data, meta }) => {
        if (cancelled) return;
        setResult({ tab, data, total: meta.total, totalPages: meta.totalPages });
        if (tab === 'waiting') setWaitingCount(meta.total);
        if (page > 1 && page > meta.totalPages) setPage(Math.max(1, meta.totalPages));
      })
      .catch((err) => !cancelled && setError(apiErrorMessage(err, 'تعذر تحميل البريد. تحقق من الاتصال ثم حاول مرة أخرى.')))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [tab, page, pageSize, version, attempt]);

  // How many wait is shown on the other tab too.
  useEffect(() => {
    if (!canLink || tab === 'waiting') return;
    let cancelled = false;
    getWaitingEmails(1, 1).then(({ meta }) => !cancelled && setWaitingCount(meta.total)).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canLink, tab, version, attempt]);

  const reload = () => setAttempt((count) => count + 1);
  const choose = (next: Tab) => {
    setTab(next);
    setPage(1);
    setDone('');
  };
  const shown = result?.tab === tab ? result : null;

  return (
    <div className="directory-page">
      <PageModule
        noPadding
        headerAction={
          <div className="directory-toolbar">
            {canLink && (
              <div className="segmented-tabs" role="group" aria-label="البريد">
                {([['linked', 'بريد العملاء'], ['waiting', 'يحتاج إلى ربط']] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={tab === value}
                    className={`segmented-tab ${tab === value ? 'active' : ''}`}
                    onClick={() => choose(value)}
                  >
                    {label}
                    {value === 'waiting' && waitingCount > 0 && <span className="nav-badge nav-badge-action email-count" dir="ltr">{waitingCount}</span>}
                  </button>
                ))}
              </div>
            )}
            <div className="directory-actions">
              <Button icon={<RotateCw size={15} />} aria-label="تحديث" title="تحديث" loading={loading} onClick={reload} />
              <Button variant="primary" icon={<SquarePen size={15} />} onClick={() => { setPicked(null); setPicking(true); }}>
                رسالة جديدة
              </Button>
            </div>
          </div>
        }
        footer={
          shown && shown.total > 0 ? (
            <Pagination
              page={page}
              totalPages={shown.totalPages}
              totalItems={shown.total}
              pageSize={pageSize}
              loading={loading}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            />
          ) : undefined
        }
      >
        {(error || done) && (
          <div className="directory-message">
            {error ? <Alert tone="critical">{error}</Alert> : <Alert tone="positive">{done}</Alert>}
          </div>
        )}
        {shown && shown.data.length > 0 ? (
          <div className="email-list">
            {shown.data.map((email) => (
              <EmailMessageCard key={email.id} email={email}>
                <div className="email-card-actions">
                  {'exact' in email ? (
                    <Button variant="primary" size="sm" icon={<Link2 size={14} />} onClick={() => { setDone(''); setLinking(email); }}>
                      ربط بعميل
                    </Button>
                  ) : (
                    email.customer_id && (
                      <Button size="sm" icon={<MailOpen size={14} />} onClick={() => setOpened({ id: email.customer_id!, name: email.customer_name ?? '' })}>
                        فتح المراسلات والرد
                      </Button>
                    )
                  )}
                  {email.customer_name && <span className="directory-hint">العميل: {email.customer_name}</span>}
                </div>
              </EmailMessageCard>
            ))}
          </div>
        ) : (
          !error && (
            <div className="stripe-empty-state">
              <div className="stripe-empty-icon"><Mail size={22} /></div>
              <div className="stripe-empty-title">
                {!shown ? 'جاري التحميل...' : tab === 'waiting' ? 'لا توجد رسائل تحتاج إلى ربط' : 'لا يوجد بريد من العملاء بعد'}
              </div>
              {shown && isAdminRole(user?.role) && tab === 'linked' && (
                <div className="stripe-empty-desc">تُضاف صناديق البريد من الإعدادات، قسم الربط والتكاملات.</div>
              )}
            </div>
          )
        )}
      </PageModule>
      {linking && (
        <LinkEmailModal
          email={linking}
          onClose={() => setLinking(null)}
          onLinked={(customer, linked) => {
            setLinking(null);
            setDone(linked > 1 ? `رُبطت ${linked} رسائل من هذا العنوان بالعميل ${customer.name}.` : `رُبطت الرسالة بالعميل ${customer.name}.`);
            reload();
          }}
        />
      )}
      {picking && (
        <Modal
          open
          onClose={() => setPicking(false)}
          title="رسالة بريد جديدة"
          subtitle="اختر العميل"
          footer={
            <>
              <Button variant="secondary" onClick={() => setPicking(false)}>إلغاء</Button>
              <Button
                variant="primary"
                disabled={!picked}
                onClick={() => {
                  setPicking(false);
                  setOpened({ id: picked!.id, name: picked!.name, isNew: true });
                }}
              >
                متابعة
              </Button>
            </>
          }
        >
          <div className="email-link-form">
            <CustomerPicker chosen={picked} onChoose={setPicked} />
          </div>
        </Modal>
      )}
      {opened && (
        <CustomerEmailsModal
          customerId={opened.id}
          customerName={opened.name}
          startWriting={opened.isNew}
          onClose={() => { setOpened(null); reload(); }}
        />
      )}
    </div>
  );
}
