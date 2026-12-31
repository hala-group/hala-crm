import { useState } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import { linkEmail, type EmailCustomer, type WaitingEmail } from '../../core/api/emails.api';
import { Alert, Button, Modal } from '../../ui';
import { CustomerPicker } from './CustomerPicker';

/** Asks whose a waiting e-mail is. */
export function LinkEmailModal({ email, onClose, onLinked }: {
  email: WaitingEmail;
  onClose: () => void;
  onLinked: (customer: EmailCustomer, linked: number) => void;
}) {
  const [chosen, setChosen] = useState<EmailCustomer | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!chosen) return;
    setSaving(true);
    setError('');
    try {
      onLinked(chosen, (await linkEmail(email.id, chosen.id)).linked);
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر ربط الرسالة. حاول مرة أخرى.'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="ربط الرسالة بعميل"
      subtitle={email.from_address}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button variant="primary" loading={saving} disabled={!chosen} onClick={() => void save()}>
            {chosen ? `ربط بـ ${chosen.name}` : 'ربط'}
          </Button>
        </>
      }
    >
      <div className="email-link-form">
        {error && <Alert tone="critical">{error}</Alert>}
        <CustomerPicker
          offers={[
            { title: 'عملاء مسجلون بهذا العنوان', customers: email.exact },
            { title: 'عملاء من نفس جهة البريد', customers: email.suggested },
          ]}
          chosen={chosen}
          onChoose={setChosen}
        />
        <p className="directory-hint">سيُحفظ العنوان مع العميل، وتُربط رسائله القادمة تلقائياً.</p>
      </div>
    </Modal>
  );
}
