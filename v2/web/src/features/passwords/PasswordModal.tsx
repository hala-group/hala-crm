import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { savePassword, type SharedPassword } from '../../core/api/passwords.api';
import { NOBODY, type Audience, type AudienceOption } from '../../core/utils/audience';
import { serviceLink } from '../../core/utils/services';
import { Alert, Button, Checkbox, Modal, TextArea, TextField } from '../../ui';
import { AudiencePicker } from '../team/AudiencePicker';

export function PasswordModal({ item, options, onClose, onSaved }: {
  /** Null for a new one. */
  item: SharedPassword | null; options: AudienceOption[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(item?.name ?? '');
  const [url, setUrl] = useState(item?.url ?? '');
  const [username, setUsername] = useState(item?.username ?? '');
  const [password, setPassword] = useState('');
  const [isShown, setIsShown] = useState(false);
  const [notes, setNotes] = useState('');
  /** Stored notes are not loaded, so that opening this dialog shows no secrets. */
  const [changesNotes, setChangesNotes] = useState(!item?.has_notes);
  const [audience, setAudience] = useState<Audience>({ ...NOBODY, ...item });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSave = !busy && Boolean(name.trim()) && Boolean(item || password);

  const save = async () => {
    if (!canSave) return;
    const link = url.trim() ? serviceLink(url) : null;
    if (url.trim() && !link) return setError('الرابط غير صحيح. مثال: https://example.com');
    setBusy(true);
    setError('');
    const { everyone, user_ids, roles, domain_ids } = audience;
    try {
      await savePassword(item?.id ?? null, {
        name: name.trim(), url: link, username: username.trim() || null, ...(password ? { password } : {}),
        ...(changesNotes ? { notes: notes.trim() || null } : {}), everyone, user_ids, roles, domain_ids,
      });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر الحفظ. حاول مرة أخرى.'));
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={busy ? () => {} : onClose} title={item ? 'تعديل كلمة المرور' : 'كلمة مرور جديدة'} footer={
      <>
        <Button disabled={busy} onClick={onClose}>إلغاء</Button>
        <Button variant="primary" loading={busy} disabled={!canSave} onClick={() => void save()}>حفظ</Button>
      </>
    }>
      <form className="task-form" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        {error && <Alert tone="critical">{error}</Alert>}
        <TextField label="الاسم *" placeholder="مثال: حساب انستجرام" value={name} maxLength={150} autoFocus onChange={(event) => setName(event.target.value)} />
        <TextField label="الرابط (اختياري)" dir="ltr" inputMode="url" placeholder="https://" value={url} maxLength={500} onChange={(event) => setUrl(event.target.value)} />
        <TextField label="اسم المستخدم أو الإيميل" dir="ltr" autoComplete="off" value={username} maxLength={300} onChange={(event) => setUsername(event.target.value)} />
        <TextField label={item ? 'كلمة مرور جديدة' : 'كلمة المرور *'} dir="ltr" type={isShown ? 'text' : 'password'} autoComplete="new-password"
          description={item ? 'اتركها فارغة لتبقى كما هي.' : undefined} value={password} maxLength={500} onChange={(event) => setPassword(event.target.value)}
          suffixAction={
            <button type="button" className="password-eye" aria-label={isShown ? 'إخفاء' : 'إظهار'} onClick={() => setIsShown(!isShown)}>
              {isShown ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          } />
        {item?.has_notes && (
          <label className="task-all-day">
            <Checkbox checked={changesNotes} onChange={setChangesNotes} ariaLabel="استبدال الملاحظات المحفوظة" />
            <span>استبدال الملاحظات المحفوظة</span>
          </label>
        )}
        {changesNotes && (
          <TextArea label="ملاحظات (تُحفظ مشفرة)" rows={3} value={notes} maxLength={2000} onChange={(event) => setNotes(event.target.value)} />
        )}
        <AudiencePicker label="من يراها" value={audience} options={options} onChange={setAudience} />
        <p className="domain-muted">المدير يرى كل كلمات المرور. كل عرض أو نسخ يُسجل باسم الموظف في سجل العمليات.</p>
      </form>
    </Modal>
  );
}
