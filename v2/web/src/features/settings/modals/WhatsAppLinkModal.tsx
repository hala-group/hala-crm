import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import QRCode from 'qrcode';
import { apiErrorMessage } from '../../../core/api/client';
import {
  getWhatsAppLink,
  linkWhatsAppAccount,
  type WhatsAppAccountItem,
  type WhatsAppLink,
} from '../../../core/api/settings.api';
import { formatPhoneNumber } from '../../../core/utils/format';
import { LINK_ERRORS } from '../../../core/utils/whatsapp';
import { Alert, Button, Modal } from '../../../ui';

const POLL_MS = 2_000;

/** Links a number by scanning a code with its phone, as WhatsApp Web does. */
export function WhatsAppLinkModal({
  account,
  onClose,
}: {
  /** null = closed */
  account: WhatsAppAccountItem | null;
  onClose: () => void;
}) {
  const id = account?.id;
  const [link, setLink] = useState<WhatsAppLink | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = useRef<string | undefined>(undefined);
  shown.current = id;

  const run = useCallback(async (accountId: string, request: (id: string) => Promise<WhatsAppLink>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await request(accountId);
      if (shown.current === accountId) setLink(next);
    } catch (err) {
      if (shown.current === accountId) setError(apiErrorMessage(err, 'تعذر تنفيذ الطلب، حاول مرة أخرى.'));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    setLink(null);
    setError(null);
    if (!id) return;
    void run(id, getWhatsAppLink);
    const timer = window.setInterval(() => {
      getWhatsAppLink(id)
        .then((next) => shown.current === id && setLink(next))
        .catch(() => undefined); // the next try follows
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [id, run]);

  const qr = link?.connection === 'linking' ? link.qr : null;
  useEffect(() => {
    let isCurrent = true;
    setImage(null);
    if (qr)
      void QRCode.toDataURL(qr, { width: 280, margin: 2, errorCorrectionLevel: 'L' }).then((next) => {
        if (isCurrent) setImage(next);
      });
    return () => {
      isCurrent = false;
    };
  }, [qr]);

  const isUnlinked = link?.connection === 'unlinked';
  const isConnected = link?.connection === 'connected';
  return (
    <Modal
      open={Boolean(account)}
      onClose={onClose}
      title={`ربط واتساب: ${account?.name ?? ''}`}
      subtitle="امسح الرمز من هاتف الرقم، مثل واتساب ويب"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {isConnected ? 'تم' : 'إغلاق'}
          </Button>
          {isUnlinked && (
            <Button variant="primary" loading={busy} onClick={() => id && void run(id, linkWhatsAppAccount)}>
              {link.connection_error ? 'إظهار رمز جديد' : 'إظهار الرمز'}
            </Button>
          )}
        </>
      }
    >
      <div className="wa-link" aria-live="polite">
        {error && <Alert tone="critical">{error}</Alert>}
        {link && !link.engine_running && (
          <Alert tone="critical" title="محرك واتساب لا يعمل">
            شغّل برنامج المحرك على الخادم حتى يظهر الرمز وتُرسل الرسائل.
          </Alert>
        )}
        {link?.connection_error && <Alert tone="warning">{LINK_ERRORS[link.connection_error]}</Alert>}
        {!link && !error && <div className="empty-box">جاري التحميل...</div>}
        {isUnlinked && (
          <Alert tone="info">
            هذا الربط غير رسمي من واتساب، وقد يوقف واتساب رقماً يرسل رسائل كثيرة أو مزعجة. لا تستخدم رقماً لا يمكنك الاستغناء عنه.
          </Alert>
        )}
        {link?.connection === 'linking' && (
          <>
            <div className="wa-link-code">
              {image ? <img src={image} alt="رمز ربط واتساب" width={280} height={280} /> : <span>جاري تجهيز الرمز...</span>}
            </div>
            <ol className="wa-link-steps">
              <li>افتح واتساب على هاتف هذا الرقم.</li>
              <li>من الإعدادات اختر «الأجهزة المرتبطة»، ثم «ربط جهاز».</li>
              <li>وجّه الكاميرا إلى الرمز. يتجدد الرمز تلقائياً كل فترة قصيرة.</li>
            </ol>
          </>
        )}
        {isConnected && (
          <div className="wa-link-done">
            <CheckCircle2 size={36} />
            <strong>الرقم متصل</strong>
            <span dir="ltr">{formatPhoneNumber(link.phone_number)}</span>
          </div>
        )}
        {link?.connection === 'reconnecting' && <Alert tone="info">الرقم مرتبط، وجاري إعادة الاتصال بواتساب.</Alert>}
        {link?.connection === 'unlinking' && <Alert tone="info">جاري فصل الرقم...</Alert>}
      </div>
    </Modal>
  );
}
