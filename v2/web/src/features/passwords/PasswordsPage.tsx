import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Eye, EyeOff, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import { deletePassword, getPasswords, revealPassword, type SharedPassword } from '../../core/api/passwords.api';
import { useAuth } from '../../core/context/AuthContext';
import { audienceLabels, NOBODY } from '../../core/utils/audience';
import { matchesSearch, SEARCH_FROM } from '../../core/utils/format';
import { isAdminRole } from '../../core/utils/permissions';
import { Alert, Button, PageModule, SearchField } from '../../ui';
import { ConfirmActionModal } from '../settings/modals/ConfirmActionModal';
import { useAudienceOptions } from '../team/AudiencePicker';
import { PasswordModal } from './PasswordModal';

/** A shown password disappears from the screen by itself. */
const SHOWN_MS = 30_000;

/** The sign-ins that the user was given. Administrators keep them and choose who sees them. */
export function PasswordsPage() {
  const { user } = useAuth();
  const isAdmin = isAdminRole(user?.role);
  const options = useAudienceOptions(isAdmin);
  const [items, setItems] = useState<SharedPassword[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ id: string; password: string; notes: string | null } | null>(null);
  const [edited, setEdited] = useState<{ item: SharedPassword | null } | null>(null);
  const [deleting, setDeleting] = useState<SharedPassword | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await getPasswords());
      setError('');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تحميل كلمات المرور. تحقق من الاتصال ثم حاول مرة أخرى.'));
    }
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setShown(null), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);

  const found = useMemo(() => (items ?? []).filter(({ name, username }) => matchesSearch(`${name} ${username ?? ''}`, query)), [items, query]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ العملية. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };
  const show = (id: string) => run(async () => setShown({ id, ...(await revealPassword(id)) }));
  const copy = (item: SharedPassword) => run(async () => {
    const secret = shown?.id === item.id ? shown : await revealPassword(item.id);
    try {
      await navigator.clipboard.writeText(secret.password);
      setNotice(`نُسخت كلمة مرور «${item.name}».`);
    } catch {
      // Some browsers forbid copying; the user can then do it by hand.
      setShown({ id: item.id, password: secret.password, notes: secret.notes });
      setNotice('المتصفح لم يسمح بالنسخ، فظهرت كلمة المرور لتنسخها بنفسك.');
    }
  });

  return (
    <div className="directory-page">
      <div className="dash-header">
        <h2 className="dash-title">كلمات المرور</h2>
        {isAdmin && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEdited({ item: null })}>كلمة مرور جديدة</Button>}
      </div>
      {(items?.length ?? 0) > SEARCH_FROM && <SearchField value={query} onChange={setQuery} placeholder="ابحث بالاسم أو اسم المستخدم..." />}
      {error && <Alert tone="critical">{error}</Alert>}
      {notice && <Alert tone="positive">{notice}</Alert>}
      {!items ? !error && <div className="empty-box">جاري التحميل...</div> : found.length === 0 ? (
        <div className="empty-box">{query ? 'لا توجد نتائج.' : isAdmin ? 'لم تحفظ أي كلمة مرور بعد.' : 'لم تُعطَ أي كلمة مرور بعد.'}</div>
      ) : (
        <PageModule noPadding>
          <ul className="record-list">
            {found.map((item) => {
              const secret = shown?.id === item.id ? shown : null;
              return (
                <li key={item.id} className="record-row">
                  <div className="record-main">
                    <div className="record-title">
                      <KeyRound size={16} aria-hidden="true" /><bdi>{item.name}</bdi>
                      {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`فتح موقع ${item.name}`}><ExternalLink size={14} /></a>}
                    </div>
                    {item.username && <div className="password-line"><span>المستخدم</span><bdi dir="ltr">{item.username}</bdi></div>}
                    <div className="password-line"><span>كلمة المرور</span><bdi dir="ltr" className="password-value">{secret ? secret.password : '••••••••'}</bdi></div>
                    {secret?.notes && <p className="record-text" dir="auto">{secret.notes}</p>}
                    {!secret && item.has_notes && <span className="domain-muted">معها ملاحظات تظهر عند العرض.</span>}
                    {isAdmin && (
                      <div className="task-meta">
                        <span>يراها: <bdi>{audienceLabels({ ...NOBODY, ...item }, options).join('، ') || 'المدير فقط'}</bdi></span>
                      </div>
                    )}
                    {Boolean(item.known_by?.length) && (
                      <Alert tone="warning">
                        {item.known_by!.join('، ')}: شاهد كلمة المرور من قبل ولم يعد مسموحاً له بها. الأفضل تغييرها في الموقع نفسه ثم هنا.
                      </Alert>
                    )}
                  </div>
                  <div className="record-actions">
                    <Button size="sm" variant="secondary" disabled={busy} icon={secret ? <EyeOff size={15} /> : <Eye size={15} />}
                      onClick={() => (secret ? setShown(null) : void show(item.id))}>{secret ? 'إخفاء' : 'عرض'}</Button>
                    <Button size="sm" variant="secondary" disabled={busy} icon={<Copy size={15} />} onClick={() => void copy(item)}>نسخ</Button>
                    {isAdmin && (
                      <>
                        <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={`تعديل: ${item.name}`} onClick={() => setEdited({ item })} />
                        <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={`حذف: ${item.name}`} onClick={() => setDeleting(item)} />
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </PageModule>
      )}
      {edited && (
        <PasswordModal item={edited.item} options={options} onClose={() => setEdited(null)}
          onSaved={() => { setEdited(null); setShown(null); void load(); }} />
      )}
      <ConfirmActionModal open={deleting !== null} title="حذف كلمة المرور" confirmText="حذف" loading={busy}
        message={`ستُحذف «${deleting?.name ?? ''}» نهائياً من النظام ولن تظهر لأي موظف. الحساب نفسه لا يتأثر.`}
        onClose={() => setDeleting(null)} onConfirm={() => run(async () => { await deletePassword(deleting!.id); await load(); })} />
    </div>
  );
}
