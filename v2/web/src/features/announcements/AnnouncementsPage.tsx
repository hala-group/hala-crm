import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, Users } from 'lucide-react';
import { apiErrorMessage } from '../../core/api/client';
import {
  ANNOUNCEMENTS_CHANGED_EVENT, deleteAnnouncement, getAnnouncements, getCurrentAnnouncements, readAnnouncement,
  type CurrentAnnouncement, type ManagedAnnouncement,
} from '../../core/api/announcements.api';
import { useAuth } from '../../core/context/AuthContext';
import { audienceLabels } from '../../core/utils/audience';
import { formatArabicDate, formatArabicDateTime } from '../../core/utils/format';
import { isAdminRole } from '../../core/utils/permissions';
import { Alert, Badge, Button, Modal, PageModule } from '../../ui';
import { ConfirmActionModal } from '../settings/modals/ConfirmActionModal';
import { useAudienceOptions } from '../team/AudiencePicker';
import { AnnouncementModal } from './AnnouncementModal';

type Item = CurrentAnnouncement | ManagedAnnouncement;
const isManaged = (item: Item): item is ManagedAnnouncement => 'recipients' in item;
const isOver = ({ expires_at }: Item) => Boolean(expires_at) && new Date(expires_at!) <= new Date();

/** Employees read what the management tells them. Administrators write it and see who read it. */
export function AnnouncementsPage() {
  const { user } = useAuth();
  const isAdmin = isAdminRole(user?.role);
  const options = useAudienceOptions(isAdmin);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [edited, setEdited] = useState<{ item: ManagedAnnouncement | null } | null>(null);
  const [deleting, setDeleting] = useState<ManagedAnnouncement | null>(null);
  const [readersOf, setReadersOf] = useState<ManagedAnnouncement | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await (isAdmin ? getAnnouncements() : getCurrentAnnouncements()));
      setError('');
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تحميل الإعلانات. تحقق من الاتصال ثم حاول مرة أخرى.'));
    }
  }, [isAdmin]);
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener(ANNOUNCEMENTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(ANNOUNCEMENTS_CHANGED_EVENT, reload);
  }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED_EVENT));
    } catch (err) {
      setError(apiErrorMessage(err, 'تعذر تنفيذ العملية. حاول مرة أخرى.'));
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <div className="directory-page">
      <div className="dash-header">
        <h2 className="dash-title">إعلانات الإدارة</h2>
        {isAdmin && <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEdited({ item: null })}>إعلان جديد</Button>}
      </div>
      {error && <Alert tone="critical">{error}</Alert>}
      {!items ? !error && <div className="empty-box">جاري التحميل...</div> : items.length === 0 ? (
        <div className="empty-box">{isAdmin ? 'لم تنشر أي إعلان بعد.' : 'لا توجد إعلانات الآن.'}</div>
      ) : (
        <PageModule noPadding>
          <ul className="record-list">
            {items.map((item) => (
              <li key={item.id} className="record-row">
                <div className="record-main">
                  <div className="record-title">
                    <bdi>{item.title}</bdi>
                    {isOver(item) && <Badge tone="neutral">انتهى</Badge>}
                    {!isManaged(item) && !item.is_read && <Badge tone="warning">جديد</Badge>}
                  </div>
                  <p className="record-text" dir="auto">{item.text}</p>
                  <div className="task-meta">
                    <span>{formatArabicDateTime(item.created_at)}</span>
                    {item.author_name && <span>من <bdi>{item.author_name}</bdi></span>}
                    {item.expires_at && !isOver(item) && <span>حتى {formatArabicDate(item.expires_at)}</span>}
                    {isManaged(item) && <span>إلى: <bdi>{audienceLabels(item, options).join('، ')}</bdi></span>}
                  </div>
                </div>
                <div className="record-actions">
                  {isManaged(item) ? (
                    <>
                      <Button size="sm" variant="secondary" icon={<Users size={15} />} onClick={() => setReadersOf(item)}>
                        قرأه {item.recipients.filter(({ read_at }) => read_at).length} من {item.recipients.length}
                      </Button>
                      <Button size="sm" variant="ghost" icon={<Pencil size={15} />} aria-label={`تعديل: ${item.title}`} onClick={() => setEdited({ item })} />
                      <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} aria-label={`حذف: ${item.title}`} onClick={() => setDeleting(item)} />
                    </>
                  ) : !item.is_read && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => readAnnouncement(item.id))}>قرأته</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </PageModule>
      )}

      {edited && (
        <AnnouncementModal announcement={edited.item} options={options} onClose={() => setEdited(null)}
          onSaved={() => { setEdited(null); window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED_EVENT)); }} />
      )}
      <Modal open={readersOf !== null} onClose={() => setReadersOf(null)} title="من قرأ الإعلان" subtitle={readersOf?.title}>
        {readersOf?.recipients.length === 0 && <div className="empty-box">لا يصل هذا الإعلان إلى أي موظف نشط.</div>}
        <ul className="record-list">
          {readersOf?.recipients.map(({ id, name, read_at }) => (
            <li key={id} className="reader-row">
              <bdi>{name}</bdi>
              {read_at ? <span className="domain-muted">{formatArabicDateTime(read_at)}</span> : <Badge tone="warning">لم يقرأه</Badge>}
            </li>
          ))}
        </ul>
      </Modal>
      <ConfirmActionModal open={deleting !== null} title="حذف الإعلان" confirmText="حذف" loading={busy}
        message={`سيختفي «${deleting?.title ?? ''}» من عند كل الموظفين، مع سجل من قرأه.`}
        onClose={() => setDeleting(null)} onConfirm={() => run(() => deleteAnnouncement(deleting!.id))} />
    </div>
  );
}
