import { useState } from 'react';
import { apiErrorMessage } from '../../../core/api/client';
import { saveMailbox, type Mailbox } from '../../../core/api/emails.api';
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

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
        ...rest, domain_id: domainId, username: form.username.trim() || form.from_address.trim(), imap_port, smtp_port,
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
