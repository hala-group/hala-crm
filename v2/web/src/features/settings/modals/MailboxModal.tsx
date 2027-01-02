import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { saveMailbox, type Mailbox } from '../../../core/api/emails.api';
import { getUsers, type TeamUser } from '../../../core/api/users.api';
import { useDomains } from '../../../core/context/DomainContext';
import { Alert, Button, Modal, Select, TextField } from '../../../ui';

const EMPTY = { from_address: '', from_name: '', username: '', password: '', imap_host: '', imap_port: '993', smtp_host: '', smtp_port: '465' };
type Field = keyof typeof EMPTY;

const portOf = (text: string) => (/^\d{1,5}$/.test(text.trim()) ? Number(text) : 0);

export function MailboxModal({ mailbox, onClose, onSaved }: { mailbox: Mailbox | null; onClose: () => void; onSaved: () => void }) {
  const { domains, defaultId } = useDomains();
  const [domainId, setDomainId] = useState(mailbox?.domain_id ?? defaultId);
  const [form, setForm] = useState(() =>
    mailbox
      ? {
          ...EMPTY, from_address: mailbox.from_address, from_name: mailbox.from_name ?? '', username: mailbox.username,
          imap_host: mailbox.imap_host, imap_port: String(mailbox.imap_port), smtp_host: mailbox.smtp_host, smtp_port: String(mailbox.smtp_port),
        }
      : EMPTY,
  );
  /** Null: everyone in the domain. */
  const [userIds, setUserIds] = useState(mailbox?.user_ids ?? null);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getUsers().then(setUsers).catch(() => setError('تعذر تحميل الموظفين.'));
  }, []);

  // Invoices of other domains may leave from this mailbox too.
  const members = new Set(domains.filter(({ id, invoice_mailbox_id }) => id === domainId || (mailbox && invoice_mailbox_id === mailbox.id))
    .flatMap(({ member_ids }) => member_ids));
  const free = users.filter(({ id, role, is_active }) => is_active && role !== 'admin' && members.has(id) && !userIds?.includes(id));
  const nameOfUser = (id: string) => {
    const name = users.find((user) => user.id === id)?.name ?? '...';
    return members.has(id) ? name : `${name} (خارج المجال)`;
  };

  const field = (name: Field, label: string, props: { placeholder?: string; type?: string; dir?: 'ltr'; autoComplete?: string } = {}) => (
    <TextField label={label} value={form[name]} onChange={(event) => setForm((current) => ({ ...current, [name]: event.target.value }))} {...props} />
  );

  const save = async () => {
    const [imap_port, smtp_port] = [portOf(form.imap_port), portOf(form.smtp_port)];
    if (!domainId) return setError('اختر المجال الذي يخصه الصندوق.');
    if (!form.from_address.trim() || !form.imap_host.trim() || !form.smtp_host.trim()) return setError('العنوان وخادما الاستقبال والإرسال مطلوبة.');
    if (!imap_port || !smtp_port) return setError('المنفذ رقم، مثل 993 أو 465.');
    if (!mailbox && !form.password) return setError('كلمة مرور البريد مطلوبة.');
    setSaving(true);
    setError('');
    try {
      const { password, ...rest } = form;
      await saveMailbox(mailbox?.id ?? null, {
        ...rest, domain_id: domainId, user_ids: userIds, username: form.username.trim() || form.from_address.trim(), imap_port, smtp_port,
        ...(password ? { password } : {}),
      });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الصندوق. حاول مرة أخرى.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={mailbox ? 'تعديل صندوق البريد' : 'إضافة صندوق بريد'}
      subtitle="تجد هذه البيانات عند الشركة التي تستضيف البريد"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>حفظ</Button>
        </>
      }
    >
      <form
        autoComplete="off"
        onSubmit={(event) => { event.preventDefault(); void save(); }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        <Select
          label="المجال *"
          value={domainId}
          onChange={setDomainId}
          placeholder="اختر المجال..."
          options={domains.filter(({ id, is_active }) => is_active || id === mailbox?.domain_id).map(({ id, name }) => ({ value: id, label: name }))}
        />
        {mailbox && domainId !== mailbox.domain_id && (
          <Alert tone="info">الرسائل الجديدة ستدخل المجال الجديد، وتبقى الرسائل السابقة في مجالها الحالي.</Alert>
        )}
        <Select
          label="من يستخدم هذا البريد"
          value={userIds ? 'chosen' : 'all'}
          onChange={(value) => setUserIds(value === 'chosen' ? [] : null)}
          options={[{ value: 'all', label: 'كل موظفي المجال' }, { value: 'chosen', label: 'موظفون محددون' }]}
        />
        {userIds && (
          <div className="audience-picker" role="group" aria-label="الموظفون المحددون">
            <Select
              label="الموظفون"
              searchable
              value=""
              placeholder={free.length ? 'أضف موظفاً...' : 'لا يوجد موظفون آخرون في المجال'}
              options={free.map(({ id, name }) => ({ value: id, label: name }))}
              onChange={(id) => setUserIds([...userIds, id])}
            />
            {userIds.length > 0 && (
              <div className="audience-chosen">
                {userIds.map((id) => (
                  <span key={id} className="audience-chip">
                    <bdi>{nameOfUser(id)}</bdi>
                    <button type="button" aria-label={`إزالة ${nameOfUser(id)}`} onClick={() => setUserIds(userIds.filter((other) => other !== id))}>
                      <X size={13} aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <span className="domain-muted">
              {userIds.length ? 'هم ومدير النظام فقط يرون رسائل هذا البريد ويرسلون منه.' : 'لن يستخدمه غير مدير النظام حتى تضيف موظفين.'}
            </span>
          </div>
        )}
        <div className="stripe-form-grid-2">
          {field('from_address', 'عنوان البريد *', { placeholder: 'sales@example.com', dir: 'ltr' })}
          {field('from_name', 'الاسم الذي يراه العميل')}
          {field('username', 'اسم المستخدم', { placeholder: 'نفس عنوان البريد', dir: 'ltr', autoComplete: 'off' })}
          {field('password', mailbox ? 'كلمة مرور جديدة' : 'كلمة المرور *', {
            type: 'password', dir: 'ltr', autoComplete: 'new-password', ...(mailbox ? { placeholder: 'اتركها فارغة للإبقاء على الحالية' } : {}),
          })}
          {field('imap_host', 'خادم الاستقبال IMAP *', { placeholder: 'imap.example.com', dir: 'ltr' })}
          {field('imap_port', 'منفذ الاستقبال *', { dir: 'ltr' })}
          {field('smtp_host', 'خادم الإرسال SMTP *', { placeholder: 'smtp.example.com', dir: 'ltr' })}
          {field('smtp_port', 'منفذ الإرسال *', { dir: 'ltr' })}
        </div>
      </form>
    </Modal>
  );
}
