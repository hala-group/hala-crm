import { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { writeEmail, type EmailCustomer, type EmailSender } from '../../core/api/emails.api';
import { useDomains } from '../../core/context/DomainContext';
import { Alert, Button, Select, TextArea, TextField } from '../../ui';

const ANOTHER = 'another';

/** A message to a customer that answers nothing. */
export function NewEmailForm({ customer, senders, onDraft, onSent, onCancel }: {
  customer: EmailCustomer;
  senders: EmailSender[];
  /** Tells whether something was typed that closing would lose. */
  onDraft: (hasDraft: boolean) => void;
  onSent: () => void;
  onCancel?: () => void;
}) {
  const { nameOf, selectedId } = useDomains();
  const known = [customer.email, ...customer.other_emails].filter((address): address is string => Boolean(address));
  const [senderId, setSenderId] = useState(
    () => (senders.find(({ domain_id }) => domain_id === selectedId) ?? (senders.length === 1 ? senders[0] : undefined))?.id ?? '',
  );
  const [choice, setChoice] = useState(known[0] ?? ANOTHER);
  const [address, setAddress] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef({ id: '', content: '' });

  const isNew = choice === ANOTHER;
  const to = (isNew ? address : choice).trim();

  const send = async () => {
    if (!senderId) return setError('اختر الصندوق الذي تُرسل منه الرسالة.');
    if (!to) return setError('اكتب عنوان بريد العميل.');
    if (!subject.trim() || !text.trim()) return setError('اكتب عنوان الرسالة ونصها.');
    const message = { mailbox_id: senderId, to, subject: subject.trim(), text: text.trim() };
    // Trying the same message again must not send it twice.
    const content = JSON.stringify(message);
    if (attempt.current.content !== content) attempt.current = { id: crypto.randomUUID(), content };
    setSending(true);
    setError('');
    try {
      await writeEmail(customer.id, { client_id: attempt.current.id, ...message });
      onDraft(false);
      onSent();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الرسالة. تحقق من الاتصال ثم حاول مرة أخرى.'));
      setSending(false);
    }
  };

  return (
    <form className="email-reply" onSubmit={(event) => { event.preventDefault(); if (!sending) void send(); }}>
      <strong>رسالة جديدة</strong>
      {error && <Alert tone="critical">{error}</Alert>}
      <div className="stripe-form-grid-2">
        <Select
          label="من"
          value={senderId}
          onChange={setSenderId}
          placeholder="اختر الصندوق..."
          options={senders.map(({ id, from_address, domain_id }) => ({ value: id, label: `${from_address} (${nameOf(domain_id)})` }))}
        />
        {known.length > 0 && (
          <Select
            label="إلى"
            value={choice}
            onChange={setChoice}
            options={[...known.map((value) => ({ value, label: value })), { value: ANOTHER, label: 'عنوان آخر...' }]}
          />
        )}
        {isNew && (
          <TextField
            label="بريد العميل"
            type="email"
            dir="ltr"
            maxLength={254}
            value={address}
            onChange={(event) => { setAddress(event.target.value); onDraft(true); }}
            description="سيُحفظ مع بيانات العميل"
          />
        )}
      </div>
      <TextField
        label="عنوان الرسالة"
        dir={subject ? 'auto' : 'rtl'}
        maxLength={300}
        value={subject}
        onChange={(event) => { setSubject(event.target.value); onDraft(true); }}
      />
      <TextArea
        label="النص"
        dir={text ? 'auto' : 'rtl'}
        maxLength={50_000}
        value={text}
        onChange={(event) => { setText(event.target.value); onDraft(true); }}
      />
      <div className="email-reply-actions">
        {onCancel && <Button variant="secondary" onClick={onCancel}>إلغاء</Button>}
        <Button htmlType="submit" variant="primary" icon={<Send size={14} />} loading={sending}>إرسال</Button>
      </div>
    </form>
  );
}
