import { formatArabicDate, formatArabicUnit, parseUtcDate } from './format.ts';

const IDLE_AFTER_MINUTES = 5;
const HEARTBEAT_MS = 60_000;

interface PresenceFields {
  is_online?: boolean;
  last_seen_at?: string | null;
  last_active_at?: string | null;
}

export interface PresenceLabel {
  isOnline: boolean;
  /** Connected, but nothing has been done for a while. */
  isIdle?: boolean;
  text: string;
}

/** Remembers whether the CRM was used since this was last told to the API. Opening it counts as use. */
export class ActivityMonitor {
  private isActive = true;
  private last = Date.now();

  /** True after a pause, when the return should be told at once. */
  mark(now = Date.now()): boolean {
    const isReturn = now - this.last > HEARTBEAT_MS;
    this.isActive = true;
    this.last = now;
    return isReturn;
  }

  take(): boolean {
    const wasActive = this.isActive;
    this.isActive = false;
    return wasActive;
  }

  restore(): void {
    this.isActive = true;
  }
}

export function formatPresenceLabel(user: PresenceFields, now = new Date()): PresenceLabel {
  if (user.is_online) {
    const lastActive = parseUtcDate(user.last_active_at);
    const idle = lastActive ? Math.floor((now.getTime() - lastActive.getTime()) / 60_000) : 0;
    if (idle < IDLE_AFTER_MINUTES) return { isOnline: true, text: 'متصل الآن' };
    const time = idle < 60 ? `${idle} د` : `${Math.floor(idle / 60)} س`;
    return { isOnline: true, isIdle: true, text: `متصل بلا حركة منذ ${time}` };
  }
  const lastSeen = parseUtcDate(user.last_seen_at);
  if (!lastSeen) {
    return { isOnline: false, text: 'لم يسجل دخولاً بعد' };
  }
  const diffMs = Math.max(0, now.getTime() - lastSeen.getTime());
  const diffMinutes = Math.floor(diffMs / 60_000);
  if (diffMinutes < 1) {
    return { isOnline: false, text: 'آخر ظهور منذ لحظات' };
  }
  if (diffMinutes < 60) {
    return { isOnline: false, text: `آخر ظهور منذ ${diffMinutes} د` };
  }
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const seenStart = new Date(
    lastSeen.getFullYear(),
    lastSeen.getMonth(),
    lastSeen.getDate(),
  ).getTime();
  const diffDays = Math.round((todayStart - seenStart) / (1000 * 60 * 60 * 24));
  const diffHours = Math.floor(diffMinutes / 60);

  if (diffDays <= 0 && diffHours < 24) {
    return { isOnline: false, text: `آخر ظهور منذ ${diffHours} س` };
  }
  if (diffDays === 1) {
    return { isOnline: false, text: 'آخر ظهور أمس' };
  }
  if (diffDays <= 30) {
    return { isOnline: false, text: `آخر ظهور منذ ${formatArabicUnit('day', diffDays)}` };
  }
  return { isOnline: false, text: `آخر ظهور ${formatArabicDate(lastSeen)}` };
}
