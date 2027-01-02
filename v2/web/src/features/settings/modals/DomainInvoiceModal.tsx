import { useEffect, useRef, useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { apiErrorMessage } from '../../../core/api/client';
import { ENV } from '../../../core/config/env';
import {
  INVOICE_FIELDS, removeDomainInvoiceLogo, setDomainInvoice, setDomainInvoiceLogo, type DomainDetails, type DomainInvoice,
} from '../../../core/api/domains.api';
import { getMailboxes, type Mailbox } from '../../../core/api/emails.api';
import { getTenantSettings, tenantLogoUrl, type TenantSettings } from '../../../core/api/settings.api';
import { Alert, Button, Modal, Select, TextArea, TextField } from '../../../ui';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const LABELS = {
  invoice_name: { label: 'الاسم على الفاتورة', maxLength: 255 },
  invoice_address: { label: 'العنوان', maxLength: 500 },
  invoice_phone: { label: 'الهاتف', maxLength: 100, dir: 'ltr' },
  invoice_email: { label: 'البريد الإلكتروني', maxLength: 255, dir: 'ltr' },
  invoice_website: { label: 'الموقع الإلكتروني', maxLength: 255, dir: 'ltr' },
  invoice_tax_number: { label: 'الرقم الضريبي أو السجل', maxLength: 100, dir: 'ltr' },
} as const;

/** What invoices of one domain show, and the mailbox they leave from. Empty fields show what the company has. */
export function DomainInvoiceModal({ domain, onClose, onSaved }: { domain: DomainDetails; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(() =>
    Object.fromEntries(INVOICE_FIELDS.map((name) => [name, domain[name] ?? ''])) as Record<(typeof INVOICE_FIELDS)[number], string>);
  const [mailboxId, setMailboxId] = useState(domain.invoice_mailbox_id ?? '');
  const [company, setCompany] = useState<TenantSettings | null>(null);
  const [mailboxes, setMailboxes] = useState<Mailbox[] | null>(null);
  /** Null to take the one of the company, undefined while nothing was changed. */
  const [logo, setLogo] = useState<{ file: File; url: string } | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const logoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getTenantSettings().then(setCompany).catch(() => undefined);
    getMailboxes().then(setMailboxes).catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل صناديق البريد.')));
  }, []);
  useEffect(() => () => { if (logo) URL.revokeObjectURL(logo.url); }, [logo]);

  const ownLogo = logo === undefined ? domain.invoice_logo_url && `${ENV.apiUrl}${domain.invoice_logo_url}` : logo?.url;
  const companyValue = (name: (typeof INVOICE_FIELDS)[number]) => company?.[name] || (name === 'invoice_name' ? company?.name : '') || '';
  const set = (name: (typeof INVOICE_FIELDS)[number], value: string) => setForm((prev) => ({ ...prev, [name]: value }));

  const pickLogo = (file?: File) => {
    if (!file) return;
    if (file.size > MAX_LOGO_BYTES) return setError('حجم الشعار يجب ألا يتجاوز 2 ميغابايت');
    setError('');
    setLogo({ file, url: URL.createObjectURL(file) });
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const values = Object.fromEntries(INVOICE_FIELDS.map((name) => [name, form[name].trim() || null])) as unknown as DomainInvoice;
      await setDomainInvoice(domain.id, { ...values, invoice_mailbox_id: mailboxId || null });
      if (logo) await setDomainInvoiceLogo(domain.id, logo.file);
      else if (logo === null && domain.invoice_logo_url) await removeDomainInvoiceLogo(domain.id);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ بيانات الفاتورة. حاول مرة أخرى.'));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={`فاتورة ${domain.name}`} subtitle="الخانة الفارغة تأخذ بيانات الشركة." footer={
      <>
        <Button disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={!mailboxes} onClick={() => void save()}>حفظ</Button>
      </>
    }>
      <div className="settings-modal-stack">
        {error && <Alert tone="critical">{error}</Alert>}
        <Select label="ترسل الفواتير من" value={mailboxId} onChange={setMailboxId}
          description={mailboxes?.length === 0 ? 'لا توجد صناديق بريد بعد. أضفها من تبويب التكاملات.'
            : mailboxId ? 'فاتورة كل طلب جديد في هذا المجال ترسل للعميل تلقائياً من هذا البريد.' : 'بدون بريد محدد يختار الموظف البريد عند الإرسال.'}
          options={[
            { value: '', label: 'بدون بريد محدد' },
            ...(mailboxes ?? []).filter(({ id, is_active }) => is_active || id === mailboxId)
              .map(({ id, from_address, is_active }) => ({ value: id, label: is_active ? from_address : `${from_address} (متوقف)` })),
          ]} />
        <div className="company-logo-row">
          <img src={ownLogo || tenantLogoUrl(company) || '/logo.webp'} alt="شعار الفاتورة" />
          <div>
            <div className="field-hint">{ownLogo ? 'شعار خاص بهذا المجال.' : 'شعار الشركة.'} PNG أو JPG أو WebP حتى 2 ميغابايت.</div>
            <div className="company-logo-actions">
              <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden
                onChange={(event) => { pickLogo(event.target.files?.[0]); event.target.value = ''; }} />
              <Button size="sm" variant="secondary" icon={<UploadCloud size={14} />} onClick={() => logoInput.current?.click()}>
                {ownLogo ? 'تغيير الشعار' : 'شعار خاص'}
              </Button>
              {ownLogo && <Button size="sm" variant="ghost" onClick={() => setLogo(null)}>الرجوع إلى شعار الشركة</Button>}
            </div>
          </div>
        </div>
        {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((name) => (
          <TextField key={name} {...LABELS[name]} placeholder={companyValue(name)} value={form[name]} onChange={(event) => set(name, event.target.value)} />
        ))}
        <TextArea label="نص آخر الفاتورة" rows={2} maxLength={1000} placeholder={companyValue('invoice_footer')} value={form.invoice_footer}
          onChange={(event) => set('invoice_footer', event.target.value)} />
      </div>
    </Modal>
  );
}
