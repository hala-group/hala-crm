import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Printer } from 'lucide-react';
import {
  PAYMENT_METHOD_OPTIONS,
  addOrderExtraItem,
  addOrderPayment,
  deleteOrder,
  downloadOrderInvoice,
  getInvoiceSenders,
  sendOrderInvoiceEmail,
  updateOrder,
  type InvoiceSenders,
  type OrderItem,
} from '../../../core/api/orders.api';
import { apiErrorMessage } from '../../../core/api/client';
import { useDomains } from '../../../core/context/DomainContext';
import { getUsers, type TeamUser } from '../../../core/api/users.api';
import { formatMoney } from '../../../core/utils/format';
import {
  Alert,
  Button,
  Modal,
  Select,
  TextArea,
  TextField,
} from '../../../ui';

const EXTRA_CATEGORY_OPTIONS = [
  { value: 'service', label: 'خدمة إضافية' },
  { value: 'fee', label: 'رسوم إدارية' },
  { value: 'gift', label: 'خصم / هدية' },
  { value: 'other', label: 'أخرى' },
];

export function AddExtraItemModal({
  open,
  orderId,
  currency,
  onClose,
  onUpdated,
}: {
  open: boolean;
  orderId: string;
  currency: string;
  onClose: () => void;
  onUpdated: (order: OrderItem) => void;
}) {
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('service');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setAmount('');
      setNotes('');
      setError(null);
    }
  }, [open]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!title.trim() || amount.trim() === '' || Number.isNaN(num)) {
      setError('اسم البند والمبلغ الصحيح مطلوبان.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await addOrderExtraItem(orderId, {
        title: title.trim(),
        amount: num,
        category,
        notes: notes.trim() || undefined,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر إضافة البند الإضافي.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="إضافة بند إضافي"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="add-extra-form" variant="primary" loading={saving}>
            إضافة البند
          </Button>
        </>
      }
    >
      <form
        id="add-extra-form"
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField
          label="عنوان البند *"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="مثال: رسوم توصيل"
        />
        <div className="stripe-form-grid-2">
          <TextField
            label={`المبلغ (${currency}) *`}
            type="number"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            dir="ltr"
            description="اكتبه بالسالب إذا كان خصماً."
          />
          <Select
            label="التصنيف"
            value={category}
            onChange={setCategory}
            options={EXTRA_CATEGORY_OPTIONS}
          />
        </div>
        <TextArea
          label="ملاحظات (اختياري)"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </form>
    </Modal>
  );
}

export function AddPaymentModal({
  open,
  order,
  onClose,
  onAdded,
}: {
  open: boolean;
  order: OrderItem;
  onClose: () => void;
  onAdded: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState(PAYMENT_METHOD_OPTIONS[0].value);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAmount(String(order.dueAmount));
    setMethod(
      PAYMENT_METHOD_OPTIONS.find(({ value }) => value === order.paymentMethod)?.value ?? PAYMENT_METHOD_OPTIONS[0].value,
    );
    setNotes('');
    setError(null);
  }, [open, order]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const value = Number(amount);
    if (!(value > 0 && value <= order.dueAmount)) {
      setError('أدخل مبلغاً أكبر من صفر ولا يزيد عن المتبقي.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await addOrderPayment(order.id, { amount: value, payment_method: method, notes: notes.trim() || undefined });
      onAdded();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر تسجيل الدفعة.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="تسجيل دفعة"
      subtitle={`المتبقي ${formatMoney(order.dueAmount, false, order.currency)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="add-payment-form" variant="primary" loading={saving}>
            تسجيل الدفعة
          </Button>
        </>
      }
    >
      <form
        id="add-payment-form"
        onSubmit={handleSubmit}
        noValidate
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        <div className="stripe-form-grid-2">
          <TextField
            label={`المبلغ (${order.currency}) *`}
            type="number"
            min={0}
            step="0.01"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Select label="طريقة الدفع" value={method} onChange={setMethod} options={PAYMENT_METHOD_OPTIONS} />
        </div>
        <TextArea label="ملاحظات (اختياري)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </form>
    </Modal>
  );
}

export function AssignTeamModal({
  open,
  order,
  onClose,
  onUpdated,
}: {
  open: boolean;
  order: OrderItem;
  onClose: () => void;
  onUpdated: (order: OrderItem) => void;
}) {
  const { canWork } = useDomains();
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [assignedTo, setAssignedTo] = useState(order.assignedToId || '');
  const [fetchedBy, setFetchedBy] = useState(order.fetchedByUserId || '');
  const [closedBy, setClosedBy] = useState(order.closedByUserId || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAssignedTo(order.assignedToId || '');
    setFetchedBy(order.fetchedByUserId || '');
    setClosedBy(order.closedByUserId || '');
    setError(null);
    getUsers()
      .then((list) => setUsers(list.filter((u) => u.is_active !== false)))
      .catch(() => setUsers([]));
  }, [open, order]);

  const userOptions = useMemo(
    () => [
      { value: '', label: 'غير محدد' },
      ...users.map((u) => ({ value: u.id, label: u.name })),
    ],
    [users],
  );
  const assigneeOptions = useMemo(
    () => [
      { value: '', label: 'غير محدد' },
      ...users
        .filter((u) => canWork(u, order.domainId))
        .map((u) => ({ value: u.id, label: u.name })),
    ],
    [users, canWork, order.domainId],
  );

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateOrder(order.id, {
        assigned_to: assignedTo || null,
        fetched_by_user_id: fetchedBy || null,
        closed_by_user_id: closedBy || null,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر تحديث المسؤولين.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="تعديل مسؤولي الطلب"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="primary" loading={saving} onClick={handleSave}>
            حفظ التغييرات
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <Select
          label="الموظف المسؤول"
          value={assignedTo}
          onChange={setAssignedTo}
          options={assigneeOptions}
          searchable
        />
        <Select
          label="جُلب بواسطة"
          value={fetchedBy}
          onChange={setFetchedBy}
          options={userOptions}
          searchable
        />
        <Select
          label="أُغلق بواسطة"
          value={closedBy}
          onChange={setClosedBy}
          options={userOptions}
          searchable
        />
      </div>
    </Modal>
  );
}

export function SendInvoiceEmailModal({
  open,
  order,
  onClose,
  onSent,
}: {
  open: boolean;
  order: OrderItem;
  onClose: () => void;
  onSent: () => void;
}) {
  const [recipientEmail, setRecipientEmail] = useState(order.email || '');
  const [customMessage, setCustomMessage] = useState('');
  const [senders, setSenders] = useState<InvoiceSenders | null>(null);
  const [mailboxId, setMailboxId] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRecipientEmail(order.email || '');
    setCustomMessage('');
    setError(null);
    setSenders(null);
    let isCurrent = true;
    getInvoiceSenders(order.id)
      .then((next) => {
        if (!isCurrent) return;
        setSenders(next);
        setMailboxId(next.default_id ?? (next.has_server ? '' : next.mailboxes[0]?.id ?? ''));
      })
      .catch((err) => {
        if (isCurrent) setError(apiErrorMessage(err, 'تعذر تحميل صناديق البريد.'));
      });
    return () => {
      isCurrent = false;
    };
  }, [open, order.id, order.email]);

  const senderOptions = [
    // Without a mailbox the API takes the usual one of the domain, so the server is offered only when there is none.
    ...(senders?.has_server && !senders.default_id ? [{ value: '', label: 'بريد النظام' }] : []),
    ...(senders?.mailboxes ?? []).map(({ id, from_address }) => ({ value: id, label: from_address })),
  ];

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!recipientEmail.trim()) {
      setError('يرجى إدخال البريد الإلكتروني للعميل.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      const { simulated, message } = await sendOrderInvoiceEmail(order.id, {
        recipientEmail: recipientEmail.trim(),
        customMessage: customMessage.trim() || undefined,
        mailbox_id: mailboxId || undefined,
        client_id: crypto.randomUUID(),
      });
      if (simulated) {
        setError(message);
        return;
      }
      onSent();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر إرسال الفاتورة بالبريد الإلكتروني.'));
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="إرسال الفاتورة بالبريد الإلكتروني"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="send-invoice-form" variant="primary" loading={sending} disabled={senderOptions.length === 0}>
            إرسال الفاتورة
          </Button>
        </>
      }
    >
      <form
        id="send-invoice-form"
        onSubmit={handleSend}
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        {senders && senderOptions.length === 0 && (
          <Alert tone="warning">لا يوجد بريد لإرسال الفاتورة منه. يضيفه المدير من الإعدادات، أو نزّل الفاتورة وأرسلها بنفسك.</Alert>
        )}
        <Select label="من" value={mailboxId} onChange={setMailboxId} options={senderOptions} disabled={senderOptions.length < 2} />
        <TextField
          label="إلى *"
          type="email"
          value={recipientEmail}
          onChange={(e) => setRecipientEmail(e.target.value)}
          placeholder="client@example.com"
          dir="ltr"
        />
        <TextArea
          label="رسالة إضافية (اختياري)"
          rows={3}
          value={customMessage}
          onChange={(e) => setCustomMessage(e.target.value)}
          placeholder="شكراً لتعاملك معنا..."
        />
      </form>
    </Modal>
  );
}

export function InvoicePreviewModal({
  open,
  order,
  onClose,
}: {
  open: boolean;
  order: OrderItem;
  onClose: () => void;
}) {
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setPdfUrl(null);
    setError(null);
    downloadOrderInvoice(order.id).then((blob) => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setPdfUrl(objectUrl);
    }).catch(() => {
      if (!cancelled) setError('تعذّر تحميل الفاتورة. حاول مرة أخرى.');
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, order.id]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`فاتورة الطلب ${order.orderNumber}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إغلاق
          </Button>
          <Button variant="primary" onClick={() => frameRef.current?.contentWindow?.print()} disabled={!pdfUrl}>
            <Printer size={14} />
            <span>طباعة</span>
          </Button>
        </>
      }
    >
      {error && <Alert tone="critical">{error}</Alert>}
      {!error && !pdfUrl && <div className="empty-box">جاري تجهيز الفاتورة...</div>}
      {pdfUrl && <iframe ref={frameRef} src={pdfUrl} title={`فاتورة الطلب ${order.orderNumber}`} style={{ width: '100%', height: '70vh', border: 0 }} />}
    </Modal>
  );
}

export function DeleteOrderModal({
  open,
  order,
  onClose,
  onDeleted,
}: {
  open: boolean;
  order: OrderItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      await deleteOrder(order.id);
      onDeleted();
    } catch {
      setError('تعذّر حذف الطلب.');
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="حذف الطلب نهائياً"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="destructive" loading={deleting} onClick={handleConfirm}>
            تأكيد الحذف
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--stripe-ink-secondary)' }}>
          هل أنت متأكد من حذف الطلب <strong>{order.orderNumber}</strong> للعميل{' '}
          <strong>{order.customerName}</strong>؟ لا يمكن التراجع عن هذا الإجراء.
        </p>
      </div>
    </Modal>
  );
}
