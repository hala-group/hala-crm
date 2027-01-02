import { useEffect, useState } from 'react';
import type { WhatsAppAccountInput, WhatsAppAccountItem } from '../../../core/api/settings.api';
import { useDomains } from '../../../core/context/DomainContext';
import { Alert, Button, Checkbox, Modal, Select, TextField } from '../../../ui';

const WA_STATUS_OPTIONS = [
  { value: 'active', label: 'نشط' },
  { value: 'inactive', label: 'متوقف (لا يستقبل ولا يرسل)' },
];

export interface WhatsAppAccountModalProps {
  open: boolean;
  account: WhatsAppAccountItem | null;
  /** Domain that a new number starts in. */
  initialDomainId: string;
  accounts: WhatsAppAccountItem[];
  saving: boolean;
  saveError: string | null;
  onClose: () => void;
  /** `withConversations`: the number moves, and its earlier conversations with it. */
  onSave: (dto: WhatsAppAccountInput, withConversations: boolean) => Promise<void>;
}

export function WhatsAppAccountModal({
  open,
  account,
  initialDomainId,
  accounts,
  saving,
  saveError,
  onClose,
  onSave,
}: WhatsAppAccountModalProps) {
  const { domains } = useDomains();
  const [domainId, setDomainId] = useState('');
  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [status, setStatus] = useState<WhatsAppAccountItem['status']>('active');
  const [withConversations, setWithConversations] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDomainId(account?.domain_id ?? initialDomainId);
    setName(account?.name ?? '');
    // The first number of a domain is the one its new conversations start from.
    setIsDefault(account ? account.is_default : !accounts.some(({ domain_id }) => domain_id === initialDomainId));
    setStatus(account?.status ?? 'active');
    setWithConversations(false);
    setFormError(null);
    // The list may reload while the form is open; what was typed must stay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, account?.id, initialDomainId]);

  const isMoving = Boolean(account) && domainId !== account?.domain_id;

  const handleSubmit = async () => {
    if (!domainId) return setFormError('يرجى اختيار مجال الرقم.');
    if (!name.trim()) return setFormError('اسم الرقم مطلوب.');
    setFormError(null);
    await onSave({ domain_id: domainId, name: name.trim(), is_default: isDefault, status }, isMoving && withConversations);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={account ? 'تعديل رقم واتساب' : 'إضافة رقم واتساب'}
      subtitle={account ? undefined : 'بعد الحفظ يظهر رمز تمسحه من هاتف الرقم، ويُقرأ رقم الهاتف تلقائياً'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void handleSubmit()}>
            {account ? 'حفظ التغييرات' : 'حفظ ومتابعة الربط'}
          </Button>
        </>
      }
    >
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit();
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {(formError || saveError) && <Alert tone="critical">{formError || saveError}</Alert>}
        <Select
          label="المجال *"
          value={domainId}
          onChange={setDomainId}
          placeholder="اختر المجال..."
          options={domains
            .filter(({ id, is_active }) => is_active || id === account?.domain_id)
            .map(({ id, name: label }) => ({ value: id, label }))}
        />
        {isMoving && (
          <>
            <Select
              label="المحادثات السابقة لهذا الرقم"
              value={withConversations ? 'move' : 'stay'}
              onChange={(value) => setWithConversations(value === 'move')}
              options={[
                { value: 'stay', label: 'تبقى في مجالها الحالي' },
                { value: 'move', label: 'تُنقل مع الرقم إلى المجال الجديد' },
              ]}
            />
            <Alert tone="info">
              {withConversations
                ? 'سيراها موظفو المجال الجديد المسموح لهم بهذا الرقم، ولن يراها موظفو المجال الحالي. العملاء المحتملون والطلبات يبقون في مجالهم.'
                : 'يدخل العملاء الجدد المجال الجديد، أما العملاء السابقون فتبقى محادثاتهم ورسائلهم الجديدة في المجال الحالي.'}
            </Alert>
          </>
        )}
        <TextField
          label="اسم الرقم داخل النظام *"
          placeholder="مثال: مبيعات التأشيرات"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="stripe-form-grid-2" style={{ alignItems: 'end' }}>
          <Select
            label="الحالة"
            value={status}
            onChange={(value) => setStatus(value as WhatsAppAccountItem['status'])}
            options={WA_STATUS_OPTIONS}
          />
          <label className="settings-inline-checkbox">
            <Checkbox checked={isDefault} onChange={setIsDefault} ariaLabel="تعيين كرقم افتراضي" />
            <span>الرقم الافتراضي للإرسال في هذا المجال</span>
          </label>
        </div>
      </form>
    </Modal>
  );
}
