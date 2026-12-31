import { useEffect, useState, type FormEvent } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import type { ConversationItem } from '../../core/api/inbox.api';
import { createLeadFromConversation } from '../../core/api/leads.api';
import { resolveCustomerTimezone, zonedDateTimeToUtcDate } from '../../core/utils/calling-time';
import { Alert, Button, Modal, TextArea, TextField } from '../../ui';
import { FollowUpField } from '../leads/components/FollowUpField';
import { ServicePicker } from '../leads/components/ServicePicker';
import { DomainChip } from '../domains/DomainChip';

export interface LeadFromConversationModalProps {
  conversation: ConversationItem | null;
  onClose: () => void;
  onCreated: (lead: { id: string; message: string }) => void;
}

/** The lead takes the domain and the customer of the conversation, so neither is asked for. */
export function LeadFromConversationModal({ conversation, onClose, onCreated }: LeadFromConversationModalProps) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(conversation?.hasContactName ? conversation.contactName : '');
    setNote('');
    setServiceIds([]);
    setFollowUp('');
    setError(null);
  }, [conversation?.id]);

  if (!conversation) return null;
  const timezone = resolveCustomerTimezone(conversation.phone, conversation.country);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      onCreated(
        await createLeadFromConversation({
          conversation_id: conversation.id,
          name: name.trim() || undefined,
          service_ids: serviceIds,
          note: note.trim() || undefined,
          follow_up_at: zonedDateTimeToUtcDate(followUp, timezone)?.toISOString(),
        }),
      );
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذّر إنشاء العميل المحتمل، حاول مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="إنشاء عميل محتمل من المحادثة"
      subtitle="يُضاف في مجال المحادثة ويُسند إليك"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button htmlType="submit" form="lead-from-conversation-form" variant="primary" size="sm" loading={saving}>
            إنشاء العميل المحتمل
          </Button>
        </>
      }
    >
      <form
        id="lead-from-conversation-form"
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {error && <Alert tone="critical">{error}</Alert>}
        <DomainChip domainId={conversation.domainId} />
        <TextField label="اسم العميل" value={name} maxLength={255} placeholder="أحمد محمد" onChange={(e) => setName(e.target.value)} />
        <ServicePicker domainId={conversation.domainId} value={serviceIds} onChange={setServiceIds} />
        <FollowUpField value={followUp} onChange={setFollowUp} timezone={timezone} label="موعد المتابعة (اختياري)" />
        <TextArea label="ملاحظة (اختياري)" rows={2} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} />
      </form>
    </Modal>
  );
}
