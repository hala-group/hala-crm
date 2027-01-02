import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationItem,
} from '../api/notifications.api';
import { useAuth } from './AuthContext';

interface NotificationsContextValue {
  items: NotificationItem[];
  loading: boolean;
  error: string | null;
  unreadCount: number;
  actionableUnreadCount: number;
  refresh: (silent?: boolean) => Promise<void>;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

const AUTO_REFRESH_MS = 60_000;

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { isLoggedIn, user } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (silent = false) => {
      if (!isLoggedIn) {
        setItems([]);
        setError(null);
        return;
      }
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const list = await getMyNotifications();
        setItems(list);
      } catch {
        setError('تعذر تحميل الإشعارات، تحقق من الاتصال وحاول مجدداً.');
      } finally {
        setLoading(false);
      }
    },
    [isLoggedIn],
  );

  useEffect(() => {
    if (!isLoggedIn) {
      setItems([]);
      return;
    }
    refresh(false);

    const intervalId = window.setInterval(() => {
      refresh(true);
    }, AUTO_REFRESH_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        refresh(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // Another role sees other notifications.
  }, [isLoggedIn, refresh, user?.role]);

  const markRead = useCallback(async (id: string) => {
    setItems((prev) =>
      prev.map((n) => (n.id === id ? { ...n, status: 'read' as const } : n)),
    );
    try {
      await markNotificationRead(id);
    } catch {
      // Keep UI responsive; next sync corrects if needed
    }
  }, []);

  const markAllRead = useCallback(async () => {
    if (!user?.id) return;
    setItems((prev) => prev.map((n) => ({ ...n, status: 'read' as const })));
    try {
      await markAllNotificationsRead(user.id);
    } catch {
      setError('تعذر تحديث حالة الإشعارات.');
    }
  }, [user?.id]);

  const unreadCount = useMemo(
    () => items.filter((n) => n.status === 'unread').length,
    [items],
  );

  const actionableUnreadCount = useMemo(
    () => items.filter((n) => n.status === 'unread' && n.isActionable).length,
    [items],
  );

  const value = useMemo<NotificationsContextValue>(
    () => ({
      items,
      loading,
      error,
      unreadCount,
      actionableUnreadCount,
      refresh,
      markRead,
      markAllRead,
    }),
    [items, loading, error, unreadCount, actionableUnreadCount, refresh, markRead, markAllRead],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within NotificationsProvider');
  }
  return ctx;
}
