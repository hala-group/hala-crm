import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, ExternalLink, Plus, Trash2, UploadCloud, UserCheck } from 'lucide-react';
import {
  PAYMENT_METHOD_OPTIONS,
  createOrder,
  getOrderById,
  getOrders,
  updateOrder,
  uploadOrderProof,
  type OrderItem,
} from '../../core/api/orders.api';
import { apiErrorMessage } from '../../core/api/client';
import { getLead } from '../../core/api/leads.api';
import { getUsers, type TeamUser } from '../../core/api/users.api';
import { useAuth } from '../../core/context/AuthContext';
import { useCompany } from '../../core/context/CompanyContext';
import { useDomains, useNewRecordDomain } from '../../core/context/DomainContext';
import { countryName } from '../../core/utils/countries';
import { formatArabicDate, formatMoney, formatPhoneNumber, matchesPhone } from '../../core/utils/format';
import { formatMonths } from '../../core/utils/orders-display';
import {
  countriesFrom,
  lineIsValid,
  lineOfService,
  lineToDto,
  lineTotal,
  normalizePhoneForSubmit,
  splitPhoneWithCountry,
  validateWizardCustomer,
  type LineDraft,
} from '../../core/utils/order-wizard';
import { Alert, Button, Divider, Modal, PageModule, Select, TextArea, TextField } from '../../ui';
import { DomainSelect } from '../domains/DomainSelect';
import { OrderLinesEditor } from './components/OrderLinesEditor';
import { WizardPhoneField } from './components/WizardPhoneField';

type Step = 1 | 2 | 3 | 4;
type Paid = 'full' | 'part' | 'none';

interface ExtraDraft {
  id: string;
  title: string;
  amount: string;
  category?: string;
  notes?: string;
}

interface OrderDraft {
  fullName: string;
  /** Two-letter code, which is also the country of the phone number. */
  country: string;
  phoneInput: string;
  email: string;
  city: string;
  address: string;
  lines: LineDraft[];
  extraItems: ExtraDraft[];
  /** "YYYY-MM-DD" */
  startsOn: string;
  paid: Paid;
  paidAmount: string;
  paymentMethod: string;
  paymentProofUrl: string;
  assignedToId: string;
  fetchedByUserId: string;
  notes: string;
}

/** One draft for each user: several people may use the same browser. */
const draftKey = (userId = '') => `hala_order_wizard_draft_v2:${userId}`;

const STEPS = [
  { num: 1, label: 'بيانات العميل' },
  { num: 2, label: 'الخدمات' },
  { num: 3, label: 'الدفع' },
  { num: 4, label: 'المراجعة' },
] as const;

const PAID_OPTIONS: { value: Paid; label: string }[] = [
  { value: 'full', label: 'دفع المبلغ كاملاً' },
  { value: 'part', label: 'دفع جزءاً من المبلغ' },
  { value: 'none', label: 'لم يدفع بعد' },
];

const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
/** Noon, so that the day stays the same in other time zones. */
const startTime = (day: string) => new Date(`${day}T12:00:00`);

const emptyDraft = (country: string): OrderDraft => ({
  fullName: '',
  country,
  phoneInput: '',
  email: '',
  city: '',
  address: '',
  lines: [],
  extraItems: [],
  startsOn: isoDay(new Date()),
  paid: 'full',
  paidAmount: '',
  paymentMethod: PAYMENT_METHOD_OPTIONS[0].value,
  paymentProofUrl: '',
  assignedToId: '',
  fetchedByUserId: '',
  notes: '',
});

function readSavedDraft(userId?: string): { step: Step; domainId: string; draft: Partial<OrderDraft> } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey(userId)) || 'null');
    if (!saved || typeof saved.draft !== 'object') return null;
    return { step: [1, 2, 3, 4].includes(saved.step) ? saved.step : 1, domainId: String(saved.domainId || ''), draft: saved.draft };
  } catch {
    return null;
  }
}

function removeSavedDraft(userId?: string): void {
  try {
    localStorage.removeItem(draftKey(userId));
  } catch {
    // Nothing was stored then.
  }
}

/** What an order says about its customer. */
function customerOf(order: OrderItem): Pick<OrderDraft, 'fullName' | 'country' | 'phoneInput' | 'email' | 'city' | 'address'> {
  const { country, nationalNumber } = splitPhoneWithCountry(order.phone);
  return {
    fullName: order.customerName,
    country,
    phoneInput: nationalNumber,
    email: order.email,
    city: order.city,
    address: order.address,
  };
}

const linesOf = (order: OrderItem): LineDraft[] =>
  order.items.map((item) => ({
    id: item.id,
    serviceId: item.serviceId,
    name: item.name,
    recurring: item.recurring,
    durationMonths: item.durationMonths ? String(item.durationMonths) : '',
    price: String(item.unitPrice),
    quantity: String(item.quantity),
  }));

export function OrderWizardPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { currency: companyCurrency, country: home } = useCompany();
  const { domains, status: domainStatus, nameOf, canWork } = useDomains();
  const role = (user?.role || '').toLowerCase();
  const canAssignOthers = role === 'admin' || role === 'sales_supervisor';

  const editOrderId = searchParams.get('editOrder');
  const renewOrderId = editOrderId ? null : searchParams.get('renewFrom');
  const leadId = editOrderId ? null : searchParams.get('leadId');
  /** The record this order is about; its domain cannot be chosen again. */
  const sourceId = editOrderId ?? renewOrderId ?? leadId;

  const initial = useMemo(
    () => (sourceId || searchParams.get('phone') || searchParams.get('name') ? null : readSavedDraft(user?.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [draft, setDraft] = useState<OrderDraft>(() => {
    const { country, nationalNumber } = splitPhoneWithCountry(searchParams.get('phone'));
    return {
      ...emptyDraft(country),
      phoneInput: nationalNumber,
      fullName: searchParams.get('name') || '',
      email: searchParams.get('email') || '',
      city: searchParams.get('city') || '',
      address: searchParams.get('address') || '',
      ...initial?.draft,
    };
  });
  const change = (values: Partial<OrderDraft>) => setDraft((current) => ({ ...current, ...values }));

  const [step, setStep] = useState<Step>(initial?.step ?? 1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loadingSource, setLoadingSource] = useState(Boolean(sourceId));
  const [sourceDomainId, setSourceDomainId] = useState('');
  const [editing, setEditing] = useState<OrderItem | null>(null);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [existingOrders, setExistingOrders] = useState<OrderItem[]>([]);
  const [uploadingProof, setUploadingProof] = useState(false);
  /** Steps whose mistakes are shown. */
  const [checked, setChecked] = useState<Step[]>([]);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [draftSaved, setDraftSaved] = useState(Boolean(initial));
  const [duplicateAccepted, setDuplicateAccepted] = useState(Boolean(sourceId));
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [changed, setChanged] = useState(Boolean(initial));
  const proofInputRef = useRef<HTMLInputElement>(null);

  const chosen = useNewRecordDomain(initial?.domainId);
  const domainId = sourceId ? sourceDomainId : chosen.domainId;
  const isDomainMissing = !sourceId && chosen.isMissing;
  const currency = editing?.currency || companyCurrency;

  /** A change made by the user, which is worth keeping. */
  const edit = (values: Partial<OrderDraft>) => {
    setChanged(true);
    change(values);
  };

  useEffect(() => {
    if (!sourceId) getOrders().then(setExistingOrders).catch(() => setExistingOrders([]));
    if (canAssignOthers)
      getUsers()
        .then((list) => setUsers(list.filter((item) => item.is_active !== false)))
        .catch(() => setUsers([]));
  }, [canAssignOthers, sourceId]);

  // The order being edited or renewed, or the lead being sold to. Services come from the domains, so these load first.
  const domainsReady = domainStatus === 'ready';
  useEffect(() => {
    if (!sourceId || !domainsReady) return;
    let cancelled = false;
    const servicesOf = (id: string) => domains.find((domain) => domain.id === id)?.services ?? [];

    const loadOrder = async (id: string) => {
      const order = await getOrderById(id);
      if (cancelled) return;
      setSourceDomainId(order.domainId);
      if (editOrderId) {
        setEditing(order);
        change({
          ...customerOf(order),
          lines: linesOf(order),
          extraItems: order.extraItems.map((item) => ({ ...item, amount: String(item.amount) })),
          startsOn: isoDay(new Date(order.startsAt)),
          paymentMethod: order.paymentMethod === '—' ? '' : order.paymentMethod,
          paymentProofUrl: order.paymentProofUrl || '',
          assignedToId: order.assignedToId || '',
          fetchedByUserId: order.fetchedByUserId || '',
          notes: order.notes || '',
        });
        return;
      }
      const services = servicesOf(order.domainId);
      const recurring = linesOf(order).filter((line) => line.recurring);
      const lines = recurring
        .filter((line) => services.some((service) => service.id === line.serviceId && service.is_active))
        .map((line) => ({ ...line, id: undefined }));
      const stopped = recurring.filter((line) => !lines.some((kept) => kept.serviceId === line.serviceId));
      if (stopped.length)
        setNotice(`لن تُجدد خدمات متوقفة الآن: ${stopped.map(({ name }) => name).join('، ')}.`);
      // The new period follows the old one, unless that has ended already.
      const end = new Date(order.expiresAt);
      change({
        ...customerOf(order),
        lines,
        startsOn: isoDay(end > new Date() ? end : new Date()),
        assignedToId: order.assignedToId || '',
        ...(order.paymentMethod === '—' ? {} : { paymentMethod: order.paymentMethod }),
      });
    };

    const loadLead = async (id: string) => {
      const lead = await getLead(id);
      if (cancelled) return;
      setSourceDomainId(lead.domainId);
      const wanted = new Set(lead.services.filter(({ status }) => status === 'interested').map((service) => service.id));
      const { country, nationalNumber } = splitPhoneWithCountry(lead.phone);
      change({
        fullName: lead.name,
        country,
        phoneInput: nationalNumber,
        email: lead.email,
        city: lead.city,
        address: lead.address,
        assignedToId: lead.assignedToId || '',
        lines: servicesOf(lead.domainId)
          .filter((service) => service.is_active && wanted.has(service.id))
          .map((service) => lineOfService(service, companyCurrency)),
      });
    };

    setLoadingSource(true);
    (leadId && !renewOrderId ? loadLead(leadId) : loadOrder(sourceId))
      .catch((err) => {
        if (!cancelled) setError(apiErrorMessage(err, 'تعذّر تحميل البيانات. ارجع وحاول مرة أخرى.'));
      })
      .finally(() => {
        if (!cancelled) setLoadingSource(false);
      });
    return () => {
      cancelled = true;
    };
    // Only when the source itself changes: reloading the domains must not undo what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, domainsReady]);

  useEffect(() => {
    if (sourceId || !changed) return;
    try {
      localStorage.setItem(draftKey(user?.id), JSON.stringify({ step, domainId, draft }));
      setDraftSaved(true);
    } catch {
      // The draft then lasts until the page is closed.
    }
  }, [sourceId, changed, step, domainId, draft, user?.id]);

  const leave = (target = editOrderId ? `/orders/${editOrderId}` : '/orders') => {
    if (!sourceId) removeSavedDraft(user?.id);
    navigate(target);
  };

  // Services belong to a domain, so another domain starts with none.
  const chooseDomain = (id: string) => {
    if (id !== domainId) edit({ lines: [] });
    chosen.setDomainId(id);
  };

  const phone = normalizePhoneForSubmit(draft.country, draft.phoneInput);
  const customerErrors = validateWizardCustomer(draft);
  const knownOrder = useMemo(() => {
    if (duplicateAccepted || step !== 1 || phone.length < 9) return null;
    return existingOrders.find((order) => matchesPhone(order.phone, phone)) ?? null;
  }, [duplicateAccepted, step, phone, existingOrders]);

  const cents = (amount: number) => Math.round(amount * 100) / 100;
  const total = cents(
    draft.lines.reduce((sum, line) => sum + lineTotal(line), 0) +
      draft.extraItems.reduce((sum, { amount }) => sum + (Number(amount) || 0), 0),
  );
  const paidNow = draft.paid === 'full' ? total : draft.paid === 'part' ? Number(draft.paidAmount) || 0 : 0;
  const paidError =
    !editOrderId && draft.paid === 'part' && !(paidNow > 0 && paidNow <= total && cents(paidNow) === paidNow)
      ? 'أدخل مبلغاً أكبر من صفر ولا يزيد عن الإجمالي.'
      : undefined;
  const extraIsValid = ({ title, amount }: ExtraDraft) =>
    Boolean(title.trim()) && amount.trim() !== '' && Number.isFinite(Number(amount)) && cents(Number(amount)) === Number(amount);
  const startIsValid = !Number.isNaN(startTime(draft.startsOn).getTime());

  const isValid = (number: Step): boolean => {
    if (number === 1) return !isDomainMissing && !Object.values(customerErrors).some(Boolean);
    if (number === 2) return draft.lines.length > 0 && draft.lines.every(lineIsValid) && startIsValid;
    if (number === 3) return !paidError && total >= 0 && draft.extraItems.every(extraIsValid);
    return true;
  };
  const showsErrors = (number: Step) => checked.includes(number);

  /** Moves forward as far as the steps before are complete. */
  const goTo = (target: Step) => {
    setError(null);
    for (const number of [1, 2, 3] as const) {
      if (number >= target) break;
      if (isValid(number)) continue;
      setChecked((current) => [...current, number]);
      setStep(number);
      return false;
    }
    setStep(target);
    return true;
  };

  const personOptions = (list: TeamUser[]) => [
    { value: '', label: 'تلقائي (المستخدم الحالي)' },
    ...list.map(({ id, name }) => ({ value: id, label: name })),
  ];
  const assigneeOptions = personOptions(users.filter((item) => canWork(item, domainId)));
  // While the users load, the record keeps its assignee.
  const assigneeId =
    users.length === 0 || assigneeOptions.some(({ value }) => value === draft.assignedToId) ? draft.assignedToId : '';

  const handleProofUpload = async (file: File) => {
    setUploadingProof(true);
    setError(null);
    try {
      edit({ paymentProofUrl: (await uploadOrderProof(file)).url });
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر رفع إثبات الدفع.'));
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmit = async () => {
    if ((sourceId && !sourceDomainId) || !goTo(4)) return;
    setSubmitting(true);
    setError(null);
    // Emptied fields are sent when editing, and left out of a new order.
    const text = (value: string) => value.trim() || (editOrderId ? '' : undefined);
    const startChanged = !editing || isoDay(new Date(editing.startsAt)) !== draft.startsOn;
    const startsToday = draft.startsOn === isoDay(new Date());
    const payload = {
      customer: {
        name: draft.fullName.trim(),
        phone,
        email: text(draft.email),
        city: text(draft.city),
        country: draft.country,
        address: text(draft.address),
      },
      items: draft.lines.map(lineToDto),
      extra_items: draft.extraItems.map(({ id, title, amount, category, notes }) => ({
        ...(id ? { id } : {}),
        title: title.trim(),
        amount: Number(amount),
        category,
        notes,
      })),
      ...(startChanged && (editing || !startsToday) ? { starts_at: startTime(draft.startsOn).toISOString() } : {}),
      payment_method: draft.paymentMethod || undefined,
      payment_proof_url: text(draft.paymentProofUrl),
      notes: text(draft.notes),
      ...(canAssignOthers && assigneeId ? { assigned_to: assigneeId } : {}),
      ...(canAssignOthers && draft.fetchedByUserId ? { fetched_by_user_id: draft.fetchedByUserId } : {}),
    };
    try {
      const saved = editOrderId
        ? await updateOrder(editOrderId, payload)
        : await createOrder({
            ...payload,
            domain_id: domainId || undefined,
            paid_amount: paidNow,
            ...(leadId ? { lead_id: leadId } : {}),
            ...(renewOrderId ? { renewal_of: renewOrderId } : {}),
          });
      leave(`/orders/${saved.id}`);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر حفظ الطلب. تحقق من البيانات وحاول مرة أخرى.'));
      setSubmitting(false);
    }
  };

  const title = editOrderId ? 'تعديل الطلب' : renewOrderId ? 'تجديد الخدمات' : 'إنشاء طلب جديد';

  return (
    <div className="wizard-shell">
      <header className="wizard-topbar">
        <button
          type="button"
          className="wizard-back-btn"
          onClick={() => (changed ? setCancelConfirmOpen(true) : leave())}
        >
          <ArrowRight size={16} />
          <span>العودة إلى الطلبات</span>
        </button>

        {draftSaved && !sourceId && (
          <div className="wizard-draft-indicator" role="status">
            <Check size={13} strokeWidth={2.5} />
            <span>تم حفظ المسودة</span>
          </div>
        )}
      </header>

      <main className="wizard-main">
        <div className="wizard-container">
          <div className="wizard-heading-block">
            <h1 className="page-title">{title}</h1>
            <p className="page-subtitle">
              {editOrderId
                ? 'راجع تفاصيل الطلب وعدّل ما يلزم ثم احفظ التغييرات.'
                : 'حدد العميل والخدمات والدفع، ثم راجع الطلب قبل تأكيده.'}
            </p>
          </div>

          <nav className="wizard-body-stepper" aria-label="خطوات الطلب">
            {STEPS.map(({ num, label }, index) => {
              const isDone = step > num;
              const isCurrent = step === num;
              return (
                <Fragment key={num}>
                  <button
                    type="button"
                    disabled={step < num || loadingSource}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`wizard-step-node ${isCurrent ? 'is-current' : ''} ${isDone ? 'is-done' : ''} ${step < num ? 'is-future' : ''}`}
                    onClick={() => isDone && setStep(num)}
                  >
                    <span className="wizard-step-circle tabular-nums">
                      {isDone ? <Check size={13} strokeWidth={2.5} /> : num}
                    </span>
                    <span className="wizard-step-text">{label}</span>
                  </button>
                  {index < STEPS.length - 1 && (
                    <span className={`wizard-step-connector ${isDone ? 'is-done' : ''}`} aria-hidden="true" />
                  )}
                </Fragment>
              );
            })}
          </nav>

          {error && (
            <div style={{ marginBottom: 16 }}>
              <Alert tone="critical">{error}</Alert>
            </div>
          )}
          {notice && (
            <div style={{ marginBottom: 16 }}>
              <Alert tone="warning">{notice}</Alert>
            </div>
          )}

          {loadingSource && <div className="empty-box">جاري التحميل...</div>}

          {!loadingSource && step === 1 && (
            <PageModule title="بيانات العميل" subtitle={sourceId ? `المجال: ${nameOf(domainId)}` : undefined}>
              {!sourceId && (
                <div style={{ marginBottom: 12 }}>
                  <DomainSelect value={domainId} onChange={chooseDomain} showError={showsErrors(1)} />
                </div>
              )}
              <div className="stripe-form-grid-2">
                <TextField
                  label="الاسم الكامل *"
                  value={draft.fullName}
                  onChange={(e) => edit({ fullName: e.target.value })}
                  onBlur={() => setTouched((all) => ({ ...all, fullName: true }))}
                  error={touched.fullName || showsErrors(1) ? customerErrors.fullName : undefined}
                />
                <WizardPhoneField
                  label="رقم الهاتف *"
                  country={draft.country}
                  value={draft.phoneInput}
                  onCountryChange={(country) => {
                    edit({ country });
                    setDuplicateAccepted(Boolean(sourceId));
                  }}
                  onValueChange={(phoneInput) => {
                    edit({ phoneInput });
                    setDuplicateAccepted(Boolean(sourceId));
                  }}
                  onBlur={() => setTouched((all) => ({ ...all, phone: true }))}
                  error={touched.phone || showsErrors(1) ? customerErrors.phone : undefined}
                />
                <TextField
                  label="البريد الإلكتروني (اختياري)"
                  type="email"
                  value={draft.email}
                  onChange={(e) => edit({ email: e.target.value })}
                  onBlur={() => setTouched((all) => ({ ...all, email: true }))}
                  dir="ltr"
                  error={touched.email || showsErrors(1) ? customerErrors.email : undefined}
                />
                <Select
                  label="الدولة"
                  value={draft.country}
                  onChange={(country) => edit({ country })}
                  searchable
                  options={countriesFrom(home).map(({ code, name }) => ({ value: code, label: name }))}
                />
                <TextField
                  label="المدينة (اختياري)"
                  value={draft.city}
                  onChange={(e) => edit({ city: e.target.value })}
                />
                <TextField
                  label="العنوان (اختياري)"
                  value={draft.address}
                  onChange={(e) => edit({ address: e.target.value })}
                />
              </div>

              {knownOrder && (
                <div className="wizard-duplicate-notice" role="status">
                  <div className="wizard-duplicate-info">
                    <UserCheck size={17} className="wizard-duplicate-icon" />
                    <div>
                      <div className="wizard-duplicate-title">هذا العميل موجود: {knownOrder.customerName}</div>
                      <div className="wizard-duplicate-sub">
                        آخر طلب {knownOrder.orderNumber} · {knownOrder.servicesLabel}
                      </div>
                    </div>
                  </div>
                  <div className="wizard-duplicate-actions">
                    <Button variant="secondary" size="sm" onClick={() => navigate(`/orders/${knownOrder.id}`)}>
                      <ExternalLink size={13} />
                      <span>فتح الطلب</span>
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        edit(customerOf(knownOrder));
                        setDuplicateAccepted(true);
                      }}
                    >
                      استخدام بياناته
                    </Button>
                  </div>
                </div>
              )}
            </PageModule>
          )}

          {!loadingSource && step === 2 && (
            <PageModule title="الخدمات">
              <OrderLinesEditor
                domainId={domainId}
                currency={currency}
                lines={draft.lines}
                onChange={(lines) => edit({ lines })}
                showErrors={showsErrors(2)}
              />
              <div className="stripe-form-grid-2" style={{ marginTop: 14 }}>
                <TextField
                  label="تاريخ البدء"
                  type="date"
                  value={draft.startsOn}
                  onChange={(e) => edit({ startsOn: e.target.value })}
                  description={draft.lines.some((line) => line.recurring) ? 'تُحسب منه نهاية الخدمات المتجددة.' : undefined}
                  error={showsErrors(2) && !startIsValid ? 'اختر تاريخ البدء.' : undefined}
                />
              </div>
            </PageModule>
          )}

          {!loadingSource && step === 3 && (
            <PageModule title="الدفع">
              <div className="order-extras">
                <div className="order-line-head">
                  <span>رسوم أو خصم (اختياري)</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => edit({ extraItems: [...draft.extraItems, { id: '', title: '', amount: '', category: 'other' }] })}
                  >
                    <Plus size={14} />
                    <span>إضافة بند</span>
                  </Button>
                </div>
                {draft.extraItems.map((item, index) => {
                  const set = (values: Partial<ExtraDraft>) =>
                    edit({ extraItems: draft.extraItems.map((other, i) => (i === index ? { ...other, ...values } : other)) });
                  const invalid = showsErrors(3) && !extraIsValid(item);
                  return (
                    <div className="stripe-form-grid-2" key={item.id || `new-${index}`}>
                      <TextField
                        label="البند *"
                        value={item.title}
                        onChange={(e) => set({ title: e.target.value })}
                        error={invalid && !item.title.trim() ? 'اكتب اسم البند.' : undefined}
                      />
                      <div style={{ display: 'flex', alignItems: 'end', gap: 8 }}>
                        <TextField
                          label={`المبلغ (${currency}) *`}
                          type="number"
                          step="0.01"
                          dir="ltr"
                          value={item.amount}
                          onChange={(e) => set({ amount: e.target.value })}
                          description="اكتبه بالسالب إذا كان خصماً."
                          error={invalid && item.title.trim() ? 'أدخل مبلغاً صحيحاً.' : undefined}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`حذف البند ${item.title}`}
                          title="حذف البند"
                          onClick={() => edit({ extraItems: draft.extraItems.filter((_, i) => i !== index) })}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="order-wizard-total">
                <span>إجمالي الطلب</span>
                <strong className="tabular-nums" dir="ltr">
                  {formatMoney(total, false, currency)}
                </strong>
              </div>
              {total < 0 && <span className="stripe-field-error">الخصم أكبر من قيمة الطلب.</span>}

              <div className="stripe-form-grid-2" style={{ marginTop: 14 }}>
                {!editOrderId && (
                  <Select
                    label="حالة الدفع"
                    value={draft.paid}
                    onChange={(paid) => edit({ paid: paid as Paid })}
                    options={PAID_OPTIONS}
                  />
                )}
                {!editOrderId && draft.paid === 'part' && (
                  <TextField
                    label={`المبلغ المدفوع (${currency}) *`}
                    type="number"
                    min={0}
                    step="0.01"
                    dir="ltr"
                    value={draft.paidAmount}
                    onChange={(e) => edit({ paidAmount: e.target.value })}
                    error={showsErrors(3) ? paidError : undefined}
                  />
                )}
                <Select
                  label="طريقة الدفع"
                  value={draft.paymentMethod}
                  onChange={(paymentMethod) => edit({ paymentMethod })}
                  options={
                    !draft.paymentMethod || PAYMENT_METHOD_OPTIONS.some(({ value }) => value === draft.paymentMethod)
                      ? PAYMENT_METHOD_OPTIONS
                      : [{ value: draft.paymentMethod, label: draft.paymentMethod }, ...PAYMENT_METHOD_OPTIONS]
                  }
                />
                <div>
                  <div className="stripe-field-label" style={{ marginBottom: 6 }}>
                    إثبات الدفع (اختياري)
                  </div>
                  <input
                    ref={proofInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void handleProofUpload(file);
                    }}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={uploadingProof}
                      onClick={() => proofInputRef.current?.click()}
                    >
                      <UploadCloud size={14} />
                      <span>{draft.paymentProofUrl ? 'تم الرفع ✓' : 'رفع إيصال الدفع'}</span>
                    </Button>
                    {draft.paymentProofUrl && (
                      <button type="button" className="notif-action-link" onClick={() => edit({ paymentProofUrl: '' })}>
                        إزالة
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {editOrderId && (
                <p className="field-hint" style={{ marginTop: 10 }}>
                  الدفعات المسجلة لا تتغير من هنا؛ تُضاف الدفعات من صفحة الطلب.
                </p>
              )}

              {canAssignOthers && (
                <div className="stripe-form-grid-2" style={{ marginTop: 12 }}>
                  <Select
                    label="الموظف المسؤول"
                    value={assigneeId}
                    onChange={(assignedToId) => edit({ assignedToId })}
                    options={assigneeOptions}
                  />
                  <Select
                    label="مصدر الطلب"
                    value={draft.fetchedByUserId}
                    onChange={(fetchedByUserId) => edit({ fetchedByUserId })}
                    options={personOptions(users)}
                  />
                </div>
              )}
              <div style={{ marginTop: 12 }}>
                <TextArea
                  label="ملاحظات (اختياري)"
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => edit({ notes: e.target.value })}
                />
              </div>
            </PageModule>
          )}

          {!loadingSource && step === 4 && (
            <PageModule title="مراجعة وتأكيد الطلب">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <ReviewRow label="العميل">{draft.fullName}</ReviewRow>
                <ReviewRow label="الهاتف" ltr>
                  {formatPhoneNumber(phone)}
                </ReviewRow>
                {draft.email && (
                  <ReviewRow label="البريد الإلكتروني" ltr>
                    {draft.email}
                  </ReviewRow>
                )}
                <ReviewRow label="المكان">
                  {[draft.address, draft.city, countryName(draft.country)].filter(Boolean).join('، ')}
                </ReviewRow>
                {domains.length > 1 && <ReviewRow label="المجال">{nameOf(domainId)}</ReviewRow>}
                <ReviewRow label="تاريخ البدء">{formatArabicDate(startTime(draft.startsOn))}</ReviewRow>
                <Divider />
                {draft.lines.map((line) => (
                  <ReviewRow
                    key={line.id ?? line.serviceId}
                    label={[
                      line.name,
                      Number(line.quantity) > 1 && `× ${line.quantity}`,
                      line.recurring && `(${formatMonths(Number(line.durationMonths))})`,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    ltr
                  >
                    {formatMoney(lineTotal(line), false, currency)}
                  </ReviewRow>
                ))}
                {draft.extraItems.map((item, index) => (
                  <ReviewRow key={item.id || index} label={item.title} ltr>
                    {formatMoney(item.amount, false, currency)}
                  </ReviewRow>
                ))}
                <Divider />
                <div className="order-wizard-total">
                  <span>الإجمالي</span>
                  <strong className="tabular-nums" dir="ltr">
                    {formatMoney(total, false, currency)}
                  </strong>
                </div>
                {!editOrderId && (
                  <>
                    <ReviewRow label="المدفوع الآن" ltr>
                      {formatMoney(paidNow, false, currency)}
                    </ReviewRow>
                    <ReviewRow label="المتبقي" ltr>
                      {formatMoney(total - paidNow, false, currency)}
                    </ReviewRow>
                  </>
                )}
                <ReviewRow label="طريقة الدفع">{draft.paymentMethod || '—'}</ReviewRow>
              </div>
            </PageModule>
          )}
        </div>
      </main>

      <footer className="wizard-sticky-footer">
        <div className="wizard-sticky-footer-inner">
          <div className="wizard-footer-start">
            <Button variant="ghost" onClick={() => (changed ? setCancelConfirmOpen(true) : leave())}>
              إلغاء
            </Button>
            {step > 1 && (
              <Button variant="secondary" onClick={() => setStep((step - 1) as Step)}>
                رجوع
              </Button>
            )}
          </div>
          {step < 4 ? (
            <Button variant="primary" disabled={loadingSource} onClick={() => goTo((step + 1) as Step)}>
              التالي
            </Button>
          ) : (
            <Button variant="primary" loading={submitting} disabled={loadingSource} onClick={() => void handleSubmit()}>
              {editOrderId ? 'حفظ تعديلات الطلب' : 'تأكيد وإنشاء الطلب'}
            </Button>
          )}
        </div>
      </footer>

      <Modal
        open={cancelConfirmOpen}
        onClose={() => setCancelConfirmOpen(false)}
        title={editOrderId ? 'إلغاء تعديل الطلب' : 'إلغاء إنشاء الطلب'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelConfirmOpen(false)}>
              متابعة الكتابة
            </Button>
            <Button variant="destructive" onClick={() => leave()}>
              تجاهل والمغادرة
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, fontSize: 13.5, color: 'var(--stripe-ink-secondary)' }}>
          لديك بيانات غير محفوظة في هذا الطلب. هل تريد تجاهلها والمغادرة؟
        </p>
      </Modal>
    </div>
  );
}

function ReviewRow({ label, ltr = false, children }: { label: string; ltr?: boolean; children: React.ReactNode }) {
  return (
    <div className="detail-kv">
      <span className="detail-k" dir="auto">
        {label}
      </span>
      <span className={`detail-v ${ltr ? 'orders-ltr-isolate tabular-nums' : ''}`} dir={ltr ? 'ltr' : 'auto'}>
        {children}
      </span>
    </div>
  );
}
