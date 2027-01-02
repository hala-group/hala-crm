import { useCallback, useEffect, useState } from 'react';
import { Mail, MoreHorizontal, Plus, Power, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { deleteMailbox, getMailboxes, saveMailbox, type Mailbox } from '../../../core/api/emails.api';
import { useDomains } from '../../../core/context/DomainContext';
import { mailboxStatus, mailboxUsers } from '../../../core/utils/emails';
import { formatArabicDateTime } from '../../../core/utils/format';
import { ActionMenu, Alert, Badge, Button, PageModule } from '../../../ui';
import { ConfirmActionModal } from '../modals/ConfirmActionModal';
import { MailboxModal } from '../modals/MailboxModal';

const REFRESH_MS = 15_000;

/** The mailboxes that customers write to. */
export function MailboxesSection() {
  const { nameOf } = useDomains();
  const [mailboxes, setMailboxes] = useState<Mailbox[] | null>(null);
  const [editing, setEditing] = useState<Mailbox | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Mailbox | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => setMailboxes(await getMailboxes()), []);
  useEffect(() => {
    load().catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل صناديق البريد.')));
    // The engine reports whether it could open them.
    const timer = window.setInterval(() => void load().catch(() => undefined), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const change = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ الإجراء. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  const add = (
    <Button variant="primary" size="sm" icon={<Plus size={14} />} onClick={() => setEditing('new')}>
      إضافة صندوق
    </Button>
  );

  return (
    <PageModule title="صناديق البريد" subtitle="يظهر بريد العملاء الجديد هنا، ويرد الفريق عليه من نفس العنوان" headerAction={add}>
      {error && <div style={{ marginBottom: 12 }}><Alert tone="critical">{error}</Alert></div>}
      {mailboxes?.length ? (
        <div className="settings-integration-grid">
          {mailboxes.map((mailbox) => {
            const status = mailboxStatus(mailbox);
            return (
              <div key={mailbox.id} className="settings-integration-card">
                <div className="settings-wa-card-top">
                  <div className="settings-wa-card-title-wrap">
                    <div className="settings-integration-icon"><Mail size={17} /></div>
                    <div style={{ minWidth: 0 }}>
                      <div className="settings-wa-name-row"><span className="settings-wa-name" dir="ltr">{mailbox.from_address}</span></div>
                      <div className="domain-muted">المجال: {nameOf(mailbox.domain_id) || '—'}</div>
                      <div className="domain-muted">يستخدمه: {mailboxUsers(mailbox.user_ids)}</div>
                      {mailbox.synced_at && <div className="domain-muted">آخر قراءة: {formatArabicDateTime(mailbox.synced_at)}</div>}
                    </div>
                  </div>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </div>
                {status.hint && <Alert tone="warning">{status.hint}</Alert>}
                <div className="settings-integration-actions">
                  <Button variant="secondary" size="sm" onClick={() => setEditing(mailbox)}>تعديل</Button>
                  <ActionMenu
                    iconOnly
                    variant="ghost"
                    size="sm"
                    icon={<MoreHorizontal size={16} />}
                    ariaLabel="إجراءات"
                    items={[
                      {
                        id: 'power', label: mailbox.is_active ? 'إيقاف' : 'تشغيل', icon: <Power size={14} />,
                        onSelect: () => void change(() => saveMailbox(mailbox.id, { is_active: !mailbox.is_active })),
                      },
                      { id: 'delete', label: 'حذف', icon: <Trash2 size={14} />, danger: true, onSelect: () => setDeleting(mailbox) },
                    ]}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="stripe-empty-state">
          <div className="stripe-empty-icon"><Mail size={22} /></div>
          <div className="stripe-empty-title">{mailboxes || error ? 'لا توجد صناديق بريد بعد' : 'جاري التحميل...'}</div>
          {mailboxes && <div className="stripe-empty-desc">أضف صندوقاً ليظهر ما يصله من العملاء من الآن فصاعداً.</div>}
        </div>
      )}
      {editing && (
        <MailboxModal
          mailbox={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load().catch(() => undefined);
          }}
        />
      )}
      <ConfirmActionModal
        open={Boolean(deleting)}
        title="حذف صندوق البريد"
        message={`سيُحذف ربط ${deleting?.from_address ?? ''} من النظام. لا يتغير شيء في صندوق البريد نفسه.`}
        confirmText="حذف"
        loading={busy}
        onConfirm={() => change(() => deleteMailbox(deleting!.id))}
        onClose={() => setDeleting(null)}
      />
    </PageModule>
  );
}
