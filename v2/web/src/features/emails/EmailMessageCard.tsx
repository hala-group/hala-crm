import { useState, type ReactNode } from 'react';
import { Download, Paperclip } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { downloadEmailFile, type EmailItem } from '../../core/api/emails.api';
import { emailStatus, fileSize } from '../../core/utils/emails';
import { formatArabicDateTime } from '../../core/utils/format';
import { Badge } from '../../ui';
import { DomainChip } from '../domains/DomainChip';

/** One e-mail as plain text, with its files. */
export function EmailMessageCard({ email, children }: { email: EmailItem; children?: ReactNode }) {
  const [error, setError] = useState('');
  const status = emailStatus(email);
  const isOut = email.direction === 'out';

  const download = async (index: number | null, name: string) => {
    setError('');
    try {
      const url = URL.createObjectURL(await downloadEmailFile(email.id, index));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنزيل الملف. حاول مرة أخرى.'));
    }
  };

  return (
    <article className={`email-card ${isOut ? 'is-out' : ''}`}>
      <header className="email-card-header">
        <div className="email-card-who">
          <strong dir="auto">{isOut ? email.sender_name || 'الفريق' : email.from_name || email.from_address || 'مرسل غير معروف'}</strong>
          <span className="directory-hint">
            {isOut ? 'إلى ' : ''}
            <bdi dir="ltr">{isOut ? email.to_addresses.join(', ') : email.from_address}</bdi>
          </span>
          <DomainChip domainId={email.domain_id} />
        </div>
        <div className="email-card-side">
          {status && <Badge tone={status.tone}>{status.label}</Badge>}
          <time className="directory-hint">{formatArabicDateTime(email.sent_at)}</time>
        </div>
      </header>
      {/* "Re:" before Arabic text must not turn it around. */}
      <h3 className="email-card-subject" dir={/\p{Script=Arabic}/u.test(email.subject) || !email.subject ? 'rtl' : 'auto'}>{email.subject || 'بدون عنوان'}</h3>
      {email.error === 'too_large' ? (
        <p className="directory-hint">الرسالة أكبر من الحد المسموح، فلم يُنقل محتواها. افتحها من صندوق البريد نفسه.</p>
      ) : (
        <p className="email-card-text" dir="auto">{email.text || 'لا يوجد نص في الرسالة.'}</p>
      )}
      {status?.hint && <p className="directory-hint">{status.hint}</p>}
      {(email.attachments.length > 0 || email.has_source) && (
        <div className="email-card-files">
          {email.attachments.map(({ name, size }, index) => (
            <button key={index} type="button" className="email-file" onClick={() => void download(index, name)}>
              <Paperclip size={13} aria-hidden="true" />
              <span dir="auto">{name}</span>
              <small dir="ltr">{fileSize(size)}</small>
            </button>
          ))}
          {email.has_source && (
            <button type="button" className="email-file is-quiet" onClick={() => void download(null, 'email.eml')}>
              <Download size={13} aria-hidden="true" /> الرسالة الأصلية
            </button>
          )}
        </div>
      )}
      {error && <p className="email-card-error" role="alert">{error}</p>}
      {children}
    </article>
  );
}
