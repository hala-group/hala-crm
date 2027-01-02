import { useCallback, useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ANNOUNCEMENTS_CHANGED_EVENT, getCurrentAnnouncements, readAnnouncement, type CurrentAnnouncement } from '../../core/api/announcements.api';
import { useAuth } from '../../core/context/AuthContext';
import { useNotifications } from '../../core/context/NotificationsContext';
import { Button } from '../../ui';

const REFRESH_MS = 60_000;
/** Every page has its own banner; the next one starts with what the last one knew, so that the page does not jump. */
let known: { userId?: string; unread: CurrentAnnouncement[] } = { unread: [] };

/** The newest announcement that the user has not read, above every page. */
export function AnnouncementBanner() {
  const { user } = useAuth();
  const { refresh } = useNotifications();
  const [unread, setUnread] = useState(known.userId === user?.id ? known.unread : []);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (document.visibilityState === 'hidden') return;
    const next = (await getCurrentAnnouncements()).filter(({ is_read }) => !is_read);
    known = { userId: user?.id, unread: next };
    setUnread(next);
  }, [user?.id]);

  useEffect(() => {
    const reload = () => void load().catch(() => undefined);
    if (known.userId !== user?.id) setUnread([]);
    reload();
    const timer = window.setInterval(reload, REFRESH_MS);
    window.addEventListener(ANNOUNCEMENTS_CHANGED_EVENT, reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(ANNOUNCEMENTS_CHANGED_EVENT, reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [load, user?.id, user?.role]);

  const first = unread[0];
  if (!first) return null;
  const markRead = async () => {
    setBusy(true);
    try {
      await readAnnouncement(first.id);
      window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED_EVENT));
      void refresh(true);
    } catch {
      // It ended or was deleted meanwhile, or there is no connection; the list says which.
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="announcement-banner" aria-label="إعلان من الإدارة">
      <Megaphone size={20} aria-hidden="true" />
      <div className="announcement-banner-text">
        <strong dir="auto">{first.title}</strong>
        <p dir="auto">{first.text}</p>
        {unread.length > 1 && <Link to="/announcements">كل الإعلانات غير المقروءة ({unread.length})</Link>}
      </div>
      <Button size="sm" variant="primary" loading={busy} disabled={busy} onClick={() => void markRead()}>قرأته</Button>
    </section>
  );
}
