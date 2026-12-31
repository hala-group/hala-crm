import { useEffect, useState, type FormEvent } from 'react';
import { apiErrorMessage } from '../../../core/api/client';
import { recordLeadContact, type LeadItem } from '../../../core/api/leads.api';
import { useDomains } from '../../../core/context/DomainContext';
import { CONTACT_METHODS, CONTACT_OUTCOMES, endsFollowUp, needsService, needsText, type ContactMethod, type ContactOutcome } from '../../../core/utils/leads';
import {
  formatDateTimeInputInTimezone,
  resolveCustomerTimezone,
  zonedDateTimeToUtcDate,
} from '../../../core/utils/calling-time';
import { isolate } from '../../../core/utils/format';
import { Alert, Button, Modal, TextArea } from '../../../ui';
import { FollowUpField } from './FollowUpField';
import { ServicePicker } from './ServicePicker';

export interface ContactOutcomeModalProps {
  lead: LeadItem | null;
  /** The number is in the current batch, where feedback has to be written. */
  inBatch?: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

function Choices<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: { value: T; label: string }[];
  value: T | '';
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="service-picker">
      <span className="stripe-field-label">{label}</span>
      <div className="choice-chips">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className={`choice-chip ${value === option.value ? 'is-chosen' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Records how the contact went, the services and the next follow-up in one step. */
export function ContactOutcomeModal({ lead, inBatch = false, onClose, onSaved }: ContactOutcomeModalProps) {
  const timezone = resolveCustomerTimezone(lead?.phone, lead?.country);
  const wantedIds = lead?.services.filter(({ status }) => status === 'interested').map(({ id }) => id) ?? [];

  const { domains } = useDomains();
  const hasServices = domains.some(({ id, services }) => id === lead?.domainId && services.some((s) => s.is_active));

  const [method, setMethod] = useState<ContactMethod>('call');
  const [outcome, setOutcome] = useState<ContactOutcome | ''>('');
  const [note, setNote] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!lead) return;
    setMethod('call');
    setOutcome('');
    setNote('');
    setServiceIds(wantedIds);
    // A date that has passed was for this contact.
    const next = lead.followUpDateRaw && new Date(lead.followUpDateRaw) > new Date() ? lead.followUpDateRaw : null;
    setFollowUp(formatDateTimeInputInTimezone(next, timezone));
    setError(null);
  }, [lead?.id]);

  if (!lead) return null;
  const isLast = endsFollowUp(outcome);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!outcome) {
      setError('اختر نتيجة التواصل.');
      return;
    }
    if (needsService(outcome) && hasServices && serviceIds.length === 0) {
      setError('اختر خدمة واحدة على الأقل.');
      return;
    }
    const date = isLast ? null : zonedDateTimeToUtcDate(followUp, timezone);
    if (outcome === 'call_later' && !date) {
      setError('حدد موعد المتابعة، لأن العميل طلب التواصل لاحقاً.');
      return;
    }
    if (inBatch && needsText(outcome) && !note.trim()) {
      setError('اكتب ملاحظة بما قاله العميل.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await recordLeadContact(lead.id, {
        method,
        outcome,
        note: note.trim() || undefined,
        service_ids: isLast ? undefined : serviceIds,
        follow_up_at: date?.toISOString() ?? null,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر تسجيل نتيجة التواصل، حاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="تسجيل نتيجة التواصل"
      subtitle={isolate(lead.name)}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="contact-outcome-form" variant="primary" size="sm" loading={saving}>
            حفظ النتيجة
          </Button>
        </>
      }
    >
      <form id="contact-outcome-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <Choices label="طريقة التواصل" options={CONTACT_METHODS} value={method} onChange={setMethod} />
        <Choices label="النتيجة *" options={CONTACT_OUTCOMES} value={outcome} onChange={setOutcome} />
        <TextArea
          label={inBatch && outcome && needsText(outcome) ? 'الملاحظة *' : 'الملاحظة (اختياري)'}
          rows={3}
          maxLength={5000}
          placeholder="ماذا قال العميل؟"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {!isLast ? (
          <>
            <ServicePicker
              domainId={lead.domainId}
              value={serviceIds}
              onChange={setServiceIds}
              required={hasServices && needsService(outcome)}
              currentIds={lead.services.map(({ id }) => id)}
              hint={wantedIds.length ? 'الخدمة التي تلغي اختيارها تُسجَّل "غير مهتم بها".' : undefined}
            />
            <FollowUpField value={followUp} onChange={setFollowUp} timezone={timezone} />
          </>
        ) : (
          lead.stage !== 'converted' && (
            <Alert tone="info">سيُغلق العميل المحتمل ويُلغى موعد المتابعة. يمكنك فتحه من جديد إذا عاد مهتماً.</Alert>
          )
        )}
      </form>
    </Modal>
  );
}
