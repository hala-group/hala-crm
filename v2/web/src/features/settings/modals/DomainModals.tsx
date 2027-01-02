import { useEffect, useRef, useState } from 'react';
import type { DomainService, ServiceInput, ServiceType } from '../../../core/api/domains.api';
import { useCompany } from '../../../core/context/CompanyContext';
import { serviceLink } from '../../../core/utils/services';
import { currencyOptions } from '../settings.constants';
import { Alert, Button, Modal, Select, TextArea, TextField } from '../../../ui';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function DomainFormModal({
  domain,
  saving,
  error,
  onClose,
  onSave,
}: {
  /** id is null for a new domain. */
  domain: { id: string | null; name: string } | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (name: string, image: File | null) => void;
}) {
  const [name, setName] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isOpen = Boolean(domain);

  useEffect(() => {
    if (!isOpen) return;
    setName(domain?.name ?? '');
    setImage(null);
    setFormError(null);
    // Saving gives a new domain its id while the form stays open; what was typed must stay too.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const pickImage = (file: File | null) => {
    const isTooBig = Boolean(file && file.size > MAX_IMAGE_BYTES);
    setFormError(isTooBig ? 'حجم الصورة يجب ألا يتجاوز 2 ميغابايت' : null);
    if (!isTooBig) setImage(file);
  };

  const submit = () => {
    if (!name.trim()) return setFormError('اسم المجال مطلوب');
    setFormError(null);
    onSave(name.trim(), image);
  };

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      title={domain?.id ? 'تعديل المجال' : 'إضافة مجال'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            حفظ
          </Button>
        </>
      }
    >
      <form
        className="settings-modal-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {(formError || error) && <Alert tone="critical">{formError || error}</Alert>}
        <TextField
          label="اسم المجال *"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          placeholder="مثال: التأشيرات"
        />
        <div className="domain-row-actions" style={{ alignItems: 'center' }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: 'none' }}
            onChange={(e) => {
              pickImage(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
          />
          <Button variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
            اختيار صورة
          </Button>
          <span className="domain-muted" dir="auto">
            {image?.name || 'اختيارية، حتى 2 ميغابايت'}
          </span>
        </div>
      </form>
    </Modal>
  );
}

export function ServiceFormModal({
  open,
  service,
  saving,
  error,
  onClose,
  onSave,
}: {
  open: boolean;
  service: DomainService | null;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (dto: ServiceInput) => void;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ServiceType>('one_time');
  const [months, setMonths] = useState('');
  const [price, setPrice] = useState('');
  const { currency: companyCurrency } = useCompany();
  const [currency, setCurrency] = useState(companyCurrency);
  const [description, setDescription] = useState('');
  const [link, setLink] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(service?.name ?? '');
    setType(service?.type ?? 'one_time');
    setMonths(service?.duration_months ? String(service.duration_months) : '');
    setPrice(service?.default_price == null ? '' : String(service.default_price));
    setCurrency(service?.currency ?? companyCurrency);
    setDescription(service?.description ?? '');
    setLink(service?.link ?? '');
    setFormError(null);
  }, [open, service, companyCurrency]);

  const submit = () => {
    const duration = Number(months);
    const amount = price.trim() === '' ? null : Number(price);
    if (!name.trim()) return setFormError('اسم الخدمة مطلوب');
    if (type === 'recurring' && !(Number.isInteger(duration) && duration >= 1 && duration <= 120)) {
      return setFormError('مدة الخدمة المتجددة مطلوبة، من شهر إلى 120 شهراً');
    }
    if (amount !== null && !(amount >= 0)) return setFormError('السعر غير صحيح');
    const page = link.trim() ? serviceLink(link) : null;
    if (link.trim() && !page) return setFormError('لينك الخدمة غير صحيح. مثال: https://example.com/service');
    setFormError(null);
    onSave({
      name: name.trim(),
      type,
      duration_months: type === 'recurring' ? duration : null,
      default_price: amount,
      currency: amount === null ? null : currency,
      description: description.trim() || null,
      link: page,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={service ? 'تعديل الخدمة' : 'إضافة خدمة'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            حفظ
          </Button>
        </>
      }
    >
      <form
        className="settings-modal-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {(formError || error) && <Alert tone="critical">{formError || error}</Alert>}
        <TextField label="اسم الخدمة *" value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />
        <div className="stripe-form-grid-2">
          <Select
            label="النوع"
            value={type}
            onChange={(value) => setType(value as ServiceType)}
            options={[
              { value: 'one_time', label: 'مرة واحدة' },
              { value: 'recurring', label: 'متجددة' },
            ]}
          />
          {type === 'recurring' && (
            <TextField
              label="المدة بالشهور *"
              type="number"
              min={1}
              max={120}
              dir="ltr"
              value={months}
              onChange={(e) => setMonths(e.target.value)}
            />
          )}
        </div>
        <div className="stripe-form-grid-2">
          <TextField
            label="السعر الافتراضي (اختياري)"
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
          <Select
            label="العملة"
            value={currency}
            onChange={setCurrency}
            disabled={price.trim() === ''}
            options={currencyOptions(currency)}
            searchable
            description={
              price.trim() !== '' && currency !== companyCurrency
                ? `الطلبات بعملة الشركة (${companyCurrency})، فلن يظهر هذا السعر فيها تلقائياً.`
                : undefined
            }
          />
        </div>
        <TextArea
          label="شرح الخدمة (اختياري)"
          description="يظهر للموظفين عند اختيار الخدمة، ويمكنهم إرساله للعميل."
          rows={5}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <TextField
          label="لينك الخدمة (اختياري)"
          type="text"
          inputMode="url"
          dir="ltr"
          placeholder="https://"
          maxLength={500}
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </form>
    </Modal>
  );
}
