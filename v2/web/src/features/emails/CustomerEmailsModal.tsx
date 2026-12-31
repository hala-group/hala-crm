import { useCallback, useEffect, useRef, useState } from 'react';
import { Send, SquarePen } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { getCustomerEmails, replyToEmail, type CustomerEmails } from '../../core/api/emails.api';
import { lastToAnswer } from '../../core/utils/emails';
import { Alert, Button, Modal, TextArea } from '../../ui';
import { EmailMessageCard } from './EmailMessageCard';
import { NewEmailForm } from './NewEmailForm';

const REFRESH_MS = 10_000;

/** All e-mail exchanged with a customer, the reply to the last one, and new messages. */
export function CustomerEmailsModal({ customerId, customerName, startWriting = false, onClose }: {
  customerId: string;
  customerName: string;
  /** Opens with a new message instead of the reply. */
  startWriting?: boolean;
  onClose: () => void;
}) {
  const [thread, setThread] = useState<CustomerEmails | null>(null);
  const [isWriting, setIsWriting] = useState(startWriting);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef({ id: '', to: '', text: '' });
  const endRef = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const hasNewDraft = useRef(false);

  const load = useCallback(async () => {
    setThread(await getCustomerEmails(customerId));
  }, [customerId]);

  useEffect(() => {
    load().catch((err) => setError(apiErrorMessage(err, 'تعذر تحميل البريد. تحقق من الاتصال ثم حاول مرة أخرى.')));
    // Replies change their state, and new e-mail arrives.
    const timer = window.setInterval(() => void load().catch(() => undefined), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const customer = thread?.customer;
  const emails = thread?.data;
  const senders = thread?.senders ?? [];
  const count = emails?.length ?? 0;
  useEffect(() => {
    // Newer browsers return a promise here, which must not become the result of the effect.
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [count, isWriting]);

  const answered = emails?.find(({ id, can_reply }) => can_reply && id === answeringId) ?? (emails ? lastToAnswer(emails) : undefined);

  const send = async () => {
    const body = text.trim();
    if (!answered || !body || sending) return;
    // Trying the same reply again must not send it twice.
    if (attempt.current.to !== answered.id || attempt.current.text !== body)
      attempt.current = { id: crypto.randomUUID(), to: answered.id, text: body };
    setSending(true);
    setError('');
    try {
      await replyToEmail(answered.id, { client_id: attempt.current.id, text: body });
      attempt.current = { id: '', to: '', text: '' };
      setText('');
      setAnsweringId(null);
      await load().catch(() => undefined);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الرد. تحقق من الاتصال ثم حاول مرة أخرى.'));
    } finally {
      setSending(false);
    }
  };

  const close = useCallback(() => {
    if (!(input.current?.value.trim() || hasNewDraft.current) || window.confirm('لم تُرسل ما كتبته بعد. هل تريد الإغلاق وتركه؟')) onClose();
  }, [onClose]);

  const stopWriting = () => {
    hasNewDraft.current = false;
    setIsWriting(false);
  };
  const newMessage = senders.length > 0 && (
    <Button icon={<SquarePen size={14} />} onClick={() => setIsWriting(true)}>رسالة جديدة</Button>
  );

  const addresses = customer ? [customer.email, ...customer.other_emails].filter(Boolean) : [];

  return (
    <Modal
      open
      size="wide"
      onClose={close}
      title={`بريد ${customer?.name ?? customerName}`}
      subtitle={addresses.length ? addresses.join(' · ') : undefined}
    >
      <div className="email-thread">
        {!emails && !error && <p className="directory-hint">جاري التحميل...</p>}
        {emails?.length === 0 && <p className="directory-hint">لا توجد رسائل بريد مع هذا العميل بعد.</p>}
        {emails?.map((email) => (
          <EmailMessageCard key={email.id} email={email}>
            {!isWriting && email.can_reply && email.id !== answered?.id && (
              <button type="button" className="email-link" onClick={() => { setAnsweringId(email.id); input.current?.focus(); }}>
                الرد على هذه الرسالة
              </button>
            )}
            {!isWriting && answered && email.status === 'failed' && (
              <button type="button" className="email-link" onClick={() => { setText(email.text); input.current?.focus(); }}>
                إعادة النص إلى خانة الرد
              </button>
            )}
          </EmailMessageCard>
        ))}
      </div>
      {error && <Alert tone="critical">{error}</Alert>}
      {customer && isWriting && senders.length > 0 ? (
        <NewEmailForm
          customer={customer}
          senders={senders}
          onDraft={(hasDraft) => { hasNewDraft.current = hasDraft; }}
          onCancel={() => {
            if (!hasNewDraft.current || window.confirm('هل تريد ترك الرسالة التي كتبتها؟')) stopWriting();
          }}
          onSent={() => {
            stopWriting();
            void load().catch(() => undefined);
          }}
        />
      ) : answered ? (
        <form className="email-reply" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <p className="directory-hint">
            الرد على «<span dir="auto">{answered.subject || 'بدون عنوان'}</span>» إلى <bdi dir="ltr">{answered.from_address}</bdi>
          </p>
          <TextArea
            ref={input}
            aria-label="نص الرد"
            placeholder="اكتب الرد..."
            dir={text ? 'auto' : 'rtl'}
            maxLength={50_000}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="email-reply-actions">
            {!text.trim() && newMessage}
            <Button htmlType="submit" variant="primary" icon={<Send size={14} />} loading={sending} disabled={!text.trim()}>
              إرسال الرد
            </Button>
          </div>
        </form>
      ) : (
        thread && (newMessage || <p className="directory-hint">لا يوجد صندوق بريد يعمل في مجال هذا العميل، فلا يمكن الإرسال الآن.</p>)
      )}
      <div ref={endRef} />
    </Modal>
  );
}
