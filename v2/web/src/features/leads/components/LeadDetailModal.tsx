import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlarmClock, Check, CheckCircle2, ClipboardCheck, Clock, Mail, ReceiptText, X } from 'lucide-react';
import {
  addLeadNote,
  completeLeadReminder,
  removeLeadService,
  snoozeLeadReminder,
  updateLead,
  type LeadItem,
  type LeadServiceItem,
} from '../../../core/api/leads.api';
import { apiErrorMessage } from '../../../core/api/client';
import { useCompany } from '../../../core/context/CompanyContext';
import { countriesFrom, normalizePhoneForSubmit, splitPhoneWithCountry, validatePhoneField } from '../../../core/utils/order-wizard';
import { WizardPhoneField } from '../../orders/components/WizardPhoneField';
import { isHiddenNumber } from '../../../core/utils/whatsapp';
import { contactMethodLabel, contactOutcomeLabel, endsFollowUp } from '../../../core/utils/leads';
import { isolate } from '../../../core/utils/format';
import {
  formatArabicDateTimeInTimezone,
  formatDateTimeInputInTimezone,
  getFriendlyTimezoneName,
  resolveCustomerTimezone,
  zonedDateTimeToUtcDate,
} from '../../../core/utils/calling-time';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  DateTimeField,
  Divider,
  Modal,
  Select,
  TextArea,
  TextField,
} from '../../../ui';
import { CustomerEmailsModal } from '../../emails/CustomerEmailsModal';
import { ServiceInfoButton } from '../../domains/ServiceInfo';

type DetailTab = 'info' | 'reminder';

const STAGE_OPTIONS = [
  { value: 'interested', label: 'مهتم' },
  { value: 'negotiation', label: 'تفاوض' },
  { value: 'converted', label: 'تم التحويل' },
  { value: 'closed', label: 'مغلق' },
];

const SERVICE_STATUS: Record<LeadServiceItem['status'], { label: string; className: string }> = {
  interested: { label: 'مهتم بها', className: '' },
  not_interested: { label: 'غير مهتم بها', className: 'is-refused' },
  ordered: { label: 'تم طلبها', className: 'is-ordered' },
};

export interface LeadDetailModalProps {
  lead: LeadItem | null;
  currentUserName: string;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  onRecordContact: () => void;
  canOrder: boolean;
}

export function LeadDetailModal({
  lead,
  currentUserName,
  onClose,
  onUpdated,
  onRecordContact,
  canOrder,
}: LeadDetailModalProps) {
  const navigate = useNavigate();
  const { country: home, timezone: companyTimezone } = useCompany();
  const [tab, setTab] = useState<DetailTab>('info');

  // Editable fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [stage, setStage] = useState('interested');
  const [phoneCountry, setPhoneCountry] = useState(home);
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [reminderNote, setReminderNote] = useState('');

  // Status
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [emailsOpen, setEmailsOpen] = useState(false);

  // Notes
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  useEffect(() => {
    if (lead) {
      const tz = resolveCustomerTimezone(lead.phone, lead.country);
      const number = splitPhoneWithCountry(lead.phone);
      setTab('info');
      setName(lead.name || '');
      setPhone(number.nationalNumber);
      setPhoneCountry(number.country);
      setStage(lead.stage || 'interested');
      setCountry(lead.country);
      setCity(lead.city);
      setFollowUpAt(formatDateTimeInputInTimezone(lead.followUpDateRaw, tz));
      setReminderNote(lead.reminderNote || '');
      setSaveMessage(null);
      setError(null);
      setNoteText('');
      setEmailsOpen(false);
    }
  }, [lead?.id]);

  // A recorded contact changes these behind the form, and saving must not undo it.
  useEffect(() => {
    if (lead) setStage(lead.stage || 'interested');
  }, [lead?.stage]);
  useEffect(() => {
    if (!lead) return;
    const tz = resolveCustomerTimezone(lead.phone, lead.country);
    setFollowUpAt(formatDateTimeInputInTimezone(lead.followUpDateRaw, tz));
    setReminderNote(lead.reminderNote || '');
  }, [lead?.followUpDateRaw, lead?.reminderNote]);

  const customerTimezone = useMemo(
    () => resolveCustomerTimezone(lead?.phone, lead?.country),
    [lead?.phone, lead?.country],
  );
  const customerTzLabel = useMemo(
    () => getFriendlyTimezoneName(customerTimezone),
    [customerTimezone],
  );
  const previewUtcDate = useMemo(
    () => zonedDateTimeToUtcDate(followUpAt, customerTimezone),
    [followUpAt, customerTimezone],
  );

  if (!lead) return null;

  const hasReminderAdded = Boolean(lead.followUpDateRaw || followUpAt);
  const hidden = isHiddenNumber(lead.phone);

  const handleSaveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const phoneError = hidden ? undefined : validatePhoneField(phoneCountry, phone);
    if (!name.trim() || phoneError) {
      setError(phoneError ?? 'يرجى إدخال اسم العميل.');
      return;
    }

    setIsSaving(true);
    setError(null);
    setSaveMessage(null);

    try {
      await updateLead(lead.id, {
        name: name.trim(),
        ...(hidden ? {} : { phone: normalizePhoneForSubmit(phoneCountry, phone) }),
        stage,
        city: city.trim(),
        ...(country ? { country } : {}),
      });
      setSaveMessage('تم حفظ البيانات بنجاح');
      await onUpdated();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر حفظ البيانات.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveReminder = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    setSaveMessage(null);

    try {
      const utcDate = followUpAt ? zonedDateTimeToUtcDate(followUpAt, customerTimezone) : null;
      await updateLead(lead.id, {
        stage: lead.stage,
        follow_up_at: utcDate ? utcDate.toISOString() : null,
        reminder_note: reminderNote.trim(),
      });
      setSaveMessage('تم حفظ التذكير بنجاح');
      await onUpdated();
    } catch {
      setError('تعذّر حفظ التذكير.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSnooze = async (minutes = 30) => {
    setIsSaving(true);
    setError(null);
    try {
      await snoozeLeadReminder(lead.id, minutes);
      await onUpdated();
      setSaveMessage(`تم تأجيل التذكير ${minutes} دقيقة`);
    } catch {
      setError('تعذّر تأجيل التذكير.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCompleteReminder = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await completeLeadReminder(lead.id);
      setFollowUpAt('');
      setReminderNote('');
      await onUpdated();
      setSaveMessage('تم تأكيد إتمام المتابعة');
    } catch {
      setError('تعذّر إنهاء التذكير.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveService = async ({ id, name: serviceName }: LeadServiceItem) => {
    if (!window.confirm(`إزالة "${serviceName}" من خدمات العميل؟ استخدمها فقط إذا أُضيفت بالخطأ.`)) return;
    setError(null);
    try {
      await removeLeadService(lead.id, id);
      await onUpdated();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّرت إزالة الخدمة.'));
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    setSavingNote(true);
    setError(null);
    try {
      await addLeadNote(lead.id, noteText.trim());
      setNoteText('');
      await onUpdated();
    } catch {
      setError('تعذّر حفظ الملاحظة.');
    } finally {
      setSavingNote(false);
    }
  };

  const modalFooter = (
    <>
      <Button variant="secondary" size="sm" onClick={onClose}>
        إغلاق
      </Button>
      {tab === 'info' && (
        <Button
          htmlType="submit"
          form="lead-detail-info-form"
          variant="primary"
          size="sm"
          loading={isSaving}
        >
          حفظ البيانات
        </Button>
      )}
      {tab === 'reminder' && (
        <Button
          htmlType="submit"
          form="lead-detail-reminder-form"
          variant="primary"
          size="sm"
          loading={isSaving}
        >
          حفظ التذكير
        </Button>
      )}
    </>
  );

  return (
    <>
    <Modal
      open={Boolean(lead)}
      onClose={onClose}
      title={isolate(lead.name)}
      subtitle={`المسؤول: ${lead.repName}`}
      footer={modalFooter}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Segmented Tabs: 1. البيانات والملاحظات | 2. التذكير */}
        <div className="segmented-tabs" role="tablist" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'info'}
            className={`segmented-tab ${tab === 'info' ? 'active' : ''}`}
            onClick={() => {
              setTab('info');
              setSaveMessage(null);
              setError(null);
            }}
          >
            البيانات والملاحظات
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'reminder'}
            className={`segmented-tab ${tab === 'reminder' ? 'active' : ''}`}
            onClick={() => {
              setTab('reminder');
              setSaveMessage(null);
              setError(null);
            }}
          >
            <span className="tab-with-dot">
              التذكير
              {hasReminderAdded && <span className="tab-indicator-dot" aria-label="يوجد تذكير" />}
            </span>
          </button>
        </div>

        {error && <Alert tone="critical">{error}</Alert>}
        {saveMessage && <Alert tone="positive">{saveMessage}</Alert>}

        {/* TAB 1: Details + Notes */}
        {tab === 'info' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="lead-contact-row">
              <div className="service-picker">
                <span className="stripe-field-label">الخدمات</span>
                {lead.services.length === 0 ? (
                  <span className="field-hint">لم تُحدد خدمة بعد</span>
                ) : (
                  <div className="service-chips">
                    {lead.services.map((service) => (
                      <span
                        key={service.id}
                        className={`service-chip ${SERVICE_STATUS[service.status].className}`}
                        title={SERVICE_STATUS[service.status].label}
                      >
                        <span dir="auto">{service.name}</span>
                        <ServiceInfoButton serviceId={service.id} />
                        {service.status === 'ordered' ? (
                          <Check size={11} strokeWidth={2.5} aria-label="تم طلبها" />
                        ) : (
                          <button
                            type="button"
                            aria-label={`إزالة ${service.name}`}
                            onClick={() => void handleRemoveService(service)}
                          >
                            <X size={11} />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="lead-contact-actions">
                <Button variant="secondary" size="sm" onClick={() => setEmailsOpen(true)} icon={<Mail size={14} />}>
                  البريد
                </Button>
                {canOrder && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => navigate(`/orders/new?leadId=${lead.id}`)}
                    icon={<ReceiptText size={14} />}
                  >
                    إنشاء طلب
                  </Button>
                )}
                <Button variant="primary" size="sm" onClick={onRecordContact} icon={<ClipboardCheck size={14} />}>
                  تسجيل نتيجة التواصل
                </Button>
              </div>
            </div>

            <form
              id="lead-detail-info-form"
              onSubmit={handleSaveDetails}
              style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
            >
              <div className="filter-modal-grid">
                <TextField
                  label="الاسم"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="اسم العميل"
                  required
                />
                {hidden ? (
                  <TextField label="رقم الهاتف" value="رقم مخفي" disabled readOnly />
                ) : (
                  <WizardPhoneField
                    label="رقم الهاتف"
                    country={phoneCountry}
                    value={phone}
                    onCountryChange={setPhoneCountry}
                    onValueChange={setPhone}
                  />
                )}
              </div>

              <div className="filter-modal-grid">
                <Select
                  label="المرحلة"
                  value={stage}
                  onChange={setStage}
                  options={lead.stage === 'new' ? [{ value: 'new', label: 'جديد' }, ...STAGE_OPTIONS] : STAGE_OPTIONS}
                />

                <Select
                  label="الدولة"
                  value={country}
                  onChange={setCountry}
                  options={countriesFrom(home).map(({ code, name: label }) => ({ value: code, label }))}
                  placeholder="اختر الدولة..."
                  searchable
                />
                <TextField label="المدينة" value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
            </form>

            <Divider />

            {/* Notes inside Data tab */}
            <form onSubmit={handleAddNote} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <TextArea
                label={`الملاحظات (${lead.notes.length}) · ${currentUserName}`}
                placeholder="اكتب ملاحظة مختصرة..."
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                style={{ minHeight: 68 }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  htmlType="submit"
                  variant="secondary"
                  size="sm"
                  loading={savingNote}
                  disabled={!noteText.trim() || savingNote}
                >
                  إضافة ملاحظة
                </Button>
              </div>
            </form>

            {lead.notes.length > 0 && (
              <div className="notes-list">
                {lead.notes.map((n) => (
                  <article className="note-card" key={n.id}>
                    <header className="note-card-header">
                      <div className="note-card-author">
                        <Avatar name={n.author} size="sm" />
                        <span>{n.author}</span>
                      </div>
                      <time className="note-card-time ltr tabular-nums">{n.timestamp}</time>
                    </header>
                    {n.outcome && (
                      <div className="service-chips">
                        <Badge tone={endsFollowUp(n.outcome) ? 'critical' : 'info'}>
                          {[contactMethodLabel(n.type), contactOutcomeLabel(n.outcome)].filter(Boolean).join(' · ')}
                        </Badge>
                        {n.serviceNames.map((service) => (
                          <span className="service-chip" dir="auto" key={service}>
                            {service}
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="note-card-body" dir="auto">
                      {n.text}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Reminder (Separate Tab) */}
        {tab === 'reminder' && (
          <form
            id="lead-detail-reminder-form"
            onSubmit={handleSaveReminder}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span className="stripe-field-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <AlarmClock size={15} style={{ color: 'var(--stripe-brand)' }} />
                <span>إدارة التذكير والمتابعة</span>
              </span>
              {lead.followUpBadge && (
                <Badge
                  tone={lead.followUpBadge.tone}
                  icon={<Clock size={11} />}
                  title={lead.followUpBadge.tooltip}
                >
                  {lead.followUpBadge.label}
                </Badge>
              )}
            </div>

            <DateTimeField
              label={`موعد التذكير (بتوقيت العميل: ${customerTzLabel})`}
              value={followUpAt}
              onChange={setFollowUpAt}
              placeholder="اختر التاريخ والوقت..."
            />

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 12px',
                borderRadius: 'var(--radius-medium)',
                backgroundColor: 'var(--stripe-surface-subtle)',
                border: '1px solid var(--stripe-keyline)',
                fontSize: 12.5,
                color: previewUtcDate ? 'var(--stripe-ink)' : 'var(--stripe-ink-muted)',
              }}
            >
              <Clock size={14} style={{ color: 'var(--stripe-brand)', flexShrink: 0 }} />
              {previewUtcDate ? (
                <span>
                  موعد الإشعار بتوقيت الشركة ({getFriendlyTimezoneName(companyTimezone)}):{' '}
                  <strong>{formatArabicDateTimeInTimezone(previewUtcDate, companyTimezone)}</strong>
                </span>
              ) : (
                <span>
                  أدخل الموعد بتوقيت العميل ({customerTzLabel}) وسيتم ضبط الإشعار تلقائياً بما يعادله بتوقيت الشركة.
                </span>
              )}
            </div>

            <TextField
              label="ملاحظة التذكير (اختياري)"
              value={reminderNote}
              onChange={(e) => setReminderNote(e.target.value)}
              placeholder="مثال: الاتصال للتأكد من التجربة..."
            />

            {(lead.followUpDateRaw || lead.isDueForReminder) && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isSaving}
                  onClick={() => handleSnooze(30)}
                  icon={<Clock size={14} />}
                >
                  تأجيل 30 د
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isSaving}
                  onClick={handleCompleteReminder}
                  icon={<CheckCircle2 size={14} />}
                >
                  تمت المتابعة
                </Button>
              </div>
            )}
          </form>
        )}

      </div>
    </Modal>
    {emailsOpen && (
      <CustomerEmailsModal customerId={lead.customerId} customerName={lead.name} onClose={() => setEmailsOpen(false)} />
    )}
    </>
  );
}
