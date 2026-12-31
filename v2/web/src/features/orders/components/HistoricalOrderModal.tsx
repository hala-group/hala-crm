import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PAYMENT_METHOD_OPTIONS, createOrder } from '../../../core/api/orders.api';
import { apiErrorMessage } from '../../../core/api/client';
import { useCompany } from '../../../core/context/CompanyContext';
import { useNewRecordDomain } from '../../../core/context/DomainContext';
import {
  countriesFrom,
  lineIsValid,
  lineToDto,
  normalizePhoneForSubmit,
  validateWizardCustomer,
  type LineDraft,
} from '../../../core/utils/order-wizard';
import { Alert, Button, Modal, Select, TextArea, TextField } from '../../../ui';
import { DomainSelect } from '../../domains/DomainSelect';
import { OrderLinesEditor } from './OrderLinesEditor';
import { WizardPhoneField } from './WizardPhoneField';

export interface HistoricalOrderModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

/** An order that was sold before this system, kept to follow its customer and renew its services. */
export function HistoricalOrderModal({ open, onClose, onSuccess }: HistoricalOrderModalProps) {
  const { currency, country: home } = useCompany();
  const { domainId, setDomainId, isMissing: isDomainMissing } = useNewRecordDomain();
  const empty = useMemo(
    () => ({
      fullName: '',
      country: home,
      phoneInput: '',
      email: '',
      city: '',
      soldOn: '',
      paymentMethod: PAYMENT_METHOD_OPTIONS[0].value,
      notes: '',
    }),
    [home],
  );
  const [form, setForm] = useState(empty);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (values: Partial<typeof form>) => setForm((current) => ({ ...current, ...values }));

  useEffect(() => {
    if (!open) return;
    setError(null);
    setChecked(false);
  }, [open]);

  const customerErrors = validateWizardCustomer(form);
  const now = new Date();
  const soldOn = form.soldOn ? new Date(`${form.soldOn}T12:00:00`) : null;
  const dateError = !soldOn ? 'اختر تاريخ البيع.' : soldOn > now ? 'التاريخ لم يأتِ بعد.' : undefined;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    const isValid = !Object.values(customerErrors).some(Boolean) && lines.length > 0 && lines.every(lineIsValid);
    if (isDomainMissing || !isValid || dateError || !soldOn) {
      setError('أكمل البيانات المطلوبة ثم احفظ.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createOrder({
        domain_id: domainId || undefined,
        customer: {
          name: form.fullName.trim(),
          phone: normalizePhoneForSubmit(form.country, form.phoneInput),
          email: form.email.trim() || undefined,
          city: form.city.trim() || undefined,
          country: form.country,
        },
        items: lines.map(lineToDto),
        payment_method: form.paymentMethod,
        starts_at: soldOn.toISOString(),
        historical_order_date: soldOn.toISOString(),
        is_historical: true,
        notes: form.notes.trim() || undefined,
      });
      setDomainId('');
      setForm(empty);
      setLines([]);
      onSuccess();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر حفظ الطلب السابق. تحقق من البيانات وحاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="تسجيل طلب سابق"
      subtitle="طلب تم بيعه ودفعه من قبل، لمتابعة العميل وتجديد خدماته"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="historical-order-form" variant="primary" loading={saving}>
            حفظ الطلب السابق
          </Button>
        </>
      }
    >
      <form
        id="historical-order-form"
        onSubmit={handleSubmit}
        noValidate
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        <DomainSelect
          value={domainId}
          onChange={(id) => {
            setDomainId(id);
            if (id !== domainId) setLines([]);
          }}
          showError={checked}
        />
        <div className="stripe-form-grid-2">
          <TextField
            label="اسم العميل *"
            value={form.fullName}
            onChange={(e) => change({ fullName: e.target.value })}
            error={checked ? customerErrors.fullName : undefined}
          />
          <WizardPhoneField
            label="رقم الهاتف *"
            country={form.country}
            value={form.phoneInput}
            onCountryChange={(country) => change({ country })}
            onValueChange={(phoneInput) => change({ phoneInput })}
            error={checked ? customerErrors.phone : undefined}
          />
          <Select
            label="الدولة"
            value={form.country}
            onChange={(country) => change({ country })}
            options={countriesFrom(home).map(({ code, name }) => ({ value: code, label: name }))}
            searchable
          />
          <TextField label="المدينة" value={form.city} onChange={(e) => change({ city: e.target.value })} />
        </div>
        <OrderLinesEditor
          domainId={domainId}
          currency={currency}
          lines={lines}
          onChange={setLines}
          showErrors={checked}
        />
        <div className="stripe-form-grid-2">
          <TextField
            label="تاريخ البيع *"
            type="date"
            value={form.soldOn}
            onChange={(e) => change({ soldOn: e.target.value })}
            error={checked ? dateError : undefined}
          />
          <Select
            label="طريقة الدفع"
            value={form.paymentMethod}
            onChange={(paymentMethod) => change({ paymentMethod })}
            options={PAYMENT_METHOD_OPTIONS}
          />
        </div>
        <TextArea
          label="ملاحظات (اختياري)"
          rows={2}
          value={form.notes}
          onChange={(e) => change({ notes: e.target.value })}
        />
      </form>
    </Modal>
  );
}
