import { useState } from 'react';
import { apiErrorMessage } from '../../core/api/client';
import { saveAnnouncement, type ManagedAnnouncement } from '../../core/api/announcements.api';
import { isNobody, NOBODY, type Audience, type AudienceOption } from '../../core/utils/audience';
import { getLocalDateKey } from '../../core/utils/format';
import { Alert, Button, Modal, TextArea, TextField } from '../../ui';
import { AudiencePicker } from '../team/AudiencePicker';

export function AnnouncementModal({ announcement, options, onClose, onSaved }: {
  /** Null for a new one. */
  announcement: ManagedAnnouncement | null; options: AudienceOption[]; onClose: () => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState(announcement?.title ?? '');
  const [text, setText] = useState(announcement?.text ?? '');
  const [lastDay, setLastDay] = useState(announcement?.expires_at ? getLocalDateKey(new Date(announcement.expires_at)) : '');
  const [audience, setAudience] = useState<Audience>(announcement ?? { ...NOBODY, everyone: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSave = !busy && Boolean(title.trim() && text.trim()) && !isNobody(audience);

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError('');
    const { everyone, user_ids, roles, domain_ids } = audience;
    try {
      await saveAnnouncement(announcement?.id ?? null, {
        title: title.trim(), text: text.trim(), expires_at: lastDay ? new Date(`${lastDay}T23:59:59`).toISOString() : null,
        everyone, user_ids, roles, domain_ids,
      });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر حفظ الإعلان. حاول مرة أخرى.'));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={announcement ? 'تعديل الإعلان' : 'إعلان جديد'} footer={
      <>
        <Button disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={!canSave} onClick={() => void save()}>{announcement ? 'حفظ' : 'نشر'}</Button>
      </>
    }>
      <form className="task-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField label="العنوان *" value={title} maxLength={150} autoFocus onChange={(event) => setTitle(event.target.value)} />
        <TextArea label="النص *" rows={5} value={text} maxLength={4000} onChange={(event) => setText(event.target.value)} />
        <AudiencePicker label="يظهر لمن *" value={audience} options={options} onChange={setAudience} />
        <TextField label="آخر يوم يظهر فيه (اختياري)" type="date" value={lastDay} onChange={(event) => setLastDay(event.target.value)} />
        {announcement && <p className="domain-muted">من ضغط «قرأته» لن يظهر له الإعلان مرة أخرى بعد التعديل.</p>}
      </form>
    </Modal>
  );
}
