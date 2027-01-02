import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { io, type Socket } from 'socket.io-client';
import { sendAttendanceHeartbeat } from '../api/attendance.api';
import { completeLeadReminder, snoozeLeadReminder } from '../api/leads.api';
import { ENV } from '../config/env';
import { ActivityMonitor } from '../utils/presence';
import { getOrCreateDeviceId } from '../utils/device-info';
import { isAdminRole, isSupervisorRole } from '../utils/permissions';
import { playReminderChime, playWhatsAppChime } from '../utils/ringtone';
import { useAuth } from './AuthContext';
import { useDomains } from './DomainContext';
import { useNotifications } from './NotificationsContext';

export const INBOX_NEW_MESSAGE_EVENT = 'hala:inbox-new-message';
export const INBOX_CONV_UPDATED_EVENT = 'hala:inbox-conv-updated';
export const INBOX_MSG_STATUS_EVENT = 'hala:inbox-msg-status';
export const INBOX_MSG_UPDATED_EVENT = 'hala:inbox-msg-updated';
export const WHATSAPP_ACCOUNT_EVENT = 'hala:whatsapp-account';
export const WHATSAPP_LABELS_EVENT = 'hala:whatsapp-labels';

export interface LeadReminderPayload {
  lead_id: string;
  customer_name: string;
  customer_phone: string;
  reminder_note?: string | null;
  assigned_to?: string | null;
  due_at?: string;
}

export interface RealtimeContextValue {
  socketConnected: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  requestPushPermission: () => Promise<NotificationPermission | 'unsupported'>;
  activeLeadReminder: LeadReminderPayload | null;
  reminderBusy: boolean;
  dismissLeadReminder: () => void;
  snoozeActiveReminder: (minutes?: number) => Promise<void>;
  completeActiveReminder: () => Promise<void>;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

/** The API shows a user as connected for three minutes after each call. */
const HEARTBEAT_INTERVAL_MS = 60 * 1000;
const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;

function showBrowserNotification(
  title: string,
  options?: { body?: string; tag?: string; onClickUrl?: string },
): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    const notif = new Notification(title, {
      body: options?.body,
      tag: options?.tag,
      icon: '/logo.webp',
    });
    notif.onclick = () => {
      window.focus();
      if (options?.onClickUrl) {
        window.location.assign(options.onClickUrl);
      }
      notif.close();
    };
  } catch {
    // ignore Notification construction issues on restricted browsers
  }
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { isLoggedIn, token, user, logout, refreshRole } = useAuth();
  const { refresh: refreshNotifications } = useNotifications();
  const { load: loadDomains } = useDomains();
  const navigate = useNavigate();

  const [socketConnected, setSocketConnected] = useState(false);
  const [activeLeadReminder, setActiveLeadReminder] =
    useState<LeadReminderPayload | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported',
  );

  const requestPushPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPermission('unsupported');
      return 'unsupported' as const;
    }
    try {
      const res = await Notification.requestPermission();
      setPushPermission(res);
      return res;
    } catch {
      return Notification.permission;
    }
  }, []);

  // Ask cleanly once if permission is still 'default' after login (non-blocking)
  useEffect(() => {
    if (!isLoggedIn || typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission === 'default') {
      const timer = window.setTimeout(() => {
        Notification.requestPermission()
          .then((p) => setPushPermission(p))
          .catch(() => {});
      }, 3000);
      return () => window.clearTimeout(timer);
    }
  }, [isLoggedIn]);

  // Tells the API every minute that the CRM is open + automatic shift-end force logout
  useEffect(() => {
    if (!isLoggedIn) return;
    let active = true;

    const activity = new ActivityMonitor();

    const ping = async () => {
      const wasActive = activity.take();
      try {
        const res = await sendAttendanceHeartbeat(getOrCreateDeviceId(), wasActive);
        if (!active) return;
        if (res?.force_logout) {
          const msg =
            res.message ||
            'انتهت ساعات العمل الرسمية (مرور ساعة على نهاية الدوام). تم تسجيل الخروج تلقائياً لكافة الأجهزة.';
          logout();
          navigate(`/login?reason=shift_ended&message=${encodeURIComponent(msg)}`, {
            replace: true,
          });
        }
      } catch {
        // Told with the next call instead
        if (wasActive) activity.restore();
      }
    };

    // Only that something happened is noted, not what.
    const onActivity = (event: Event) => {
      // The browser also reports a move when the page changes under a pointer that rests.
      if (event.type === 'pointermove' && !(event as PointerEvent).movementX && !(event as PointerEvent).movementY) return;
      if (activity.mark()) void ping();
    };
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { capture: true, passive: true });

    void ping();
    const timer = window.setInterval(() => {
      void ping();
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      active = false;
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true });
      window.clearInterval(timer);
    };
  }, [isLoggedIn, logout, navigate]);

  // Single shared /inbox Socket.IO connection for messages & lead reminders
  useEffect(() => {
    if (!isLoggedIn || !token) {
      setSocketConnected(false);
      return;
    }

    let socket: Socket | null = null;
    let wasConnected = false;
    try {
      const urlObj = new URL(ENV.apiUrl);
      const socketUrl = `${urlObj.protocol}//${urlObj.host}/inbox`;

      socket = io(socketUrl, {
        auth: { token },
        transports: ['websocket', 'polling'],
      });

      socket.on('connect', () => {
        setSocketConnected(true);
        // A change of access or a message may have been missed while disconnected.
        void loadDomains(wasConnected);
        wasConnected = true;
      });
      socket.on('access_changed', () => {
        void refreshRole();
        void loadDomains(true);
      });
      socket.on('disconnect', () => setSocketConnected(false));
      socket.on('connect_error', () => setSocketConnected(false));

      socket.on('new_message', (msg: Record<string, unknown>) => {
        window.dispatchEvent(new CustomEvent(INBOX_NEW_MESSAGE_EVENT, { detail: msg }));

        if (msg?.direction !== 'outbound') {
          playWhatsAppChime();
          if (typeof document !== 'undefined' && document.hidden) {
            const sender =
              (typeof msg?.sender_name === 'string' && msg.sender_name) || 'عميل';
            const contentType = String(msg?.content_type || '');
            const contentStr = typeof msg?.content === 'string' ? msg.content : '';
            let body = contentStr || 'لديك رسالة جديدة في صندوق المحادثات';
            if (contentType === 'image') body = 'أرسل العميل صورة جديدة';
            else if (contentType === 'audio') body = 'أرسل العميل تسجيلاً صوتياً';
            else if (contentType === 'video') body = 'أرسل العميل فيديو';
            else if (contentType === 'document') body = 'أرسل العميل ملفاً';

            showBrowserNotification(`رسالة جديدة من ${sender}`, {
              body,
              tag: `inbox_${String(msg?.conversation_id || '')}`,
              onClickUrl: msg?.conversation_id
                ? `/inbox?conversationId=${encodeURIComponent(String(msg.conversation_id))}`
                : '/inbox',
            });
          }
        }
      });

      socket.on('conversation_updated', (conv: unknown) => {
        window.dispatchEvent(
          new CustomEvent(INBOX_CONV_UPDATED_EVENT, { detail: conv }),
        );
      });

      socket.on('message_status_updated', (data: unknown) => {
        window.dispatchEvent(
          new CustomEvent(INBOX_MSG_STATUS_EVENT, { detail: data }),
        );
      });

      socket.on('message_updated', (message: unknown) => {
        window.dispatchEvent(new CustomEvent(INBOX_MSG_UPDATED_EVENT, { detail: message }));
      });

      socket.on('whatsapp_account_updated', (account: unknown) => {
        window.dispatchEvent(new CustomEvent(WHATSAPP_ACCOUNT_EVENT, { detail: account }));
      });

      socket.on('whatsapp_labels_updated', () => {
        window.dispatchEvent(new CustomEvent(WHATSAPP_LABELS_EVENT));
      });

      socket.on('lead_reminder', (data: LeadReminderPayload) => {
        const canSee =
          !data?.assigned_to ||
          data.assigned_to === user?.id ||
          isAdminRole(user?.role) ||
          isSupervisorRole(user?.role);
        if (!canSee) return;

        setActiveLeadReminder(data);
        playReminderChime();
        showBrowserNotification(`موعد متابعة مستحق: ${data.customer_name}`, {
          body: data.reminder_note || 'لديك موعد متابعة مستحق الآن.',
          tag: `lead_reminder_${data.lead_id}`,
          onClickUrl: `/leads?leadId=${encodeURIComponent(data.lead_id)}`,
        });
        void refreshNotifications(true);
      });
    } catch {
      setSocketConnected(false);
    }

    return () => {
      if (socket) {
        socket.disconnect();
      }
      setSocketConnected(false);
    };
  }, [isLoggedIn, loadDomains, refreshNotifications, refreshRole, token, user?.id, user?.role]);

  const dismissLeadReminder = useCallback(() => {
    setActiveLeadReminder(null);
  }, []);

  const snoozeActiveReminder = useCallback(
    async (minutes = 30) => {
      if (!activeLeadReminder?.lead_id) {
        setActiveLeadReminder(null);
        return;
      }
      setReminderBusy(true);
      try {
        await snoozeLeadReminder(activeLeadReminder.lead_id, minutes);
        setActiveLeadReminder(null);
        void refreshNotifications(true);
      } finally {
        setReminderBusy(false);
      }
    },
    [activeLeadReminder, refreshNotifications],
  );

  const completeActiveReminder = useCallback(async () => {
    if (!activeLeadReminder?.lead_id) {
      setActiveLeadReminder(null);
      return;
    }
    setReminderBusy(true);
    try {
      await completeLeadReminder(activeLeadReminder.lead_id);
      setActiveLeadReminder(null);
      void refreshNotifications(true);
    } finally {
      setReminderBusy(false);
    }
  }, [activeLeadReminder, refreshNotifications]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      socketConnected,
      pushPermission,
      requestPushPermission,
      activeLeadReminder,
      reminderBusy,
      dismissLeadReminder,
      snoozeActiveReminder,
      completeActiveReminder,
    }),
    [
      socketConnected,
      pushPermission,
      requestPushPermission,
      activeLeadReminder,
      reminderBusy,
      dismissLeadReminder,
      snoozeActiveReminder,
      completeActiveReminder,
    ],
  );

  return (
    <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within RealtimeProvider');
  }
  return ctx;
}
