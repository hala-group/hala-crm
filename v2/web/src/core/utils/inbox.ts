export function isNamedInboxContact(conv: {
  contactName: string;
  hasContactName?: boolean;
  phone: string;
}): boolean {
  if (typeof conv.hasContactName === 'boolean') return conv.hasContactName;
  const cleaned = (conv.contactName || '').trim();
  if (
    !cleaned ||
    cleaned === 'غير معروف' ||
    cleaned.toLowerCase() === 'unknown' ||
    cleaned === (conv.phone || '').trim()
  ) {
    return false;
  }
  return /\p{L}/u.test(cleaned);
}

/**
 * Returns whether the current message continues a consecutive group from the same sender
 * within the same local calendar day.
 */
export function isSameSenderAsPrevious(
  messages: ReadonlyArray<{ direction: 'incoming' | 'outgoing'; createdAt?: string }>,
  index: number,
  getDayKey?: (iso?: string) => string,
): boolean {
  if (index <= 0 || index >= messages.length) return false;
  const curr = messages[index];
  const prev = messages[index - 1];
  if (curr.direction !== prev.direction) return false;
  if (getDayKey && curr.createdAt && prev.createdAt) {
    return getDayKey(curr.createdAt) === getDayKey(prev.createdAt);
  }
  return true;
}

const READ_STORAGE_KEY = 'hala_inbox_read_at_v1';
export const INBOX_UNREAD_EVENT = 'hala:inbox-unread-updated';

export function readInboxReadMap(): Record<string, number> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export function writeInboxReadMap(map: Record<string, number>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function parseActivityTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0;
  const str = String(iso).trim();
  if (!str) return 0;
  const normalized =
    !str.endsWith('Z') && !/[+-]\d{2}(:\d{2})?$/.test(str) ? `${str.replace(' ', 'T')}Z` : str;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? 0 : ms;
}

export function computeConversationUnreadCount(
  conv: {
    id: string;
    unreadCountRaw?: number;
    lastMessageAt: string | null;
    lastMessageDirection: 'incoming' | 'outgoing' | null;
  },
  readAtMap: Record<string, number>,
): number {
  const readAt = readAtMap[conv.id] || 0;
  const lastMs = parseActivityTimestamp(conv.lastMessageAt);

  if (typeof conv.unreadCountRaw === 'number' && conv.unreadCountRaw >= 0) {
    if (readAt > 0 && (lastMs === 0 || readAt >= lastMs)) {
      return 0;
    }
    return conv.unreadCountRaw;
  }

  if (conv.lastMessageDirection === 'incoming') {
    if (readAt === 0) return 1;
    if (lastMs > 0 && lastMs > readAt) return 1;
  }

  return 0;
}

export function computeTotalInboxUnread(
  conversations: ReadonlyArray<{
    id: string;
    unreadCountRaw?: number;
    lastMessageAt: string | null;
    lastMessageDirection: 'incoming' | 'outgoing' | null;
  }>,
  readAtMap: Record<string, number>,
): number {
  return conversations.reduce(
    (sum, c) => sum + computeConversationUnreadCount(c, readAtMap),
    0,
  );
}

export function markConversationReadInMap(
  prevMap: Record<string, number>,
  conversationId: string,
  lastMessageAt?: string | null,
  nowMs = Date.now(),
): Record<string, number> {
  const msgMs = parseActivityTimestamp(lastMessageAt);
  const nextTs = Math.max(nowMs, msgMs);
  if ((prevMap[conversationId] || 0) >= nextTs) {
    return prevMap;
  }
  const next = { ...prevMap, [conversationId]: nextTs };
  writeInboxReadMap(next);
  return next;
}

export function broadcastInboxUnreadCount(totalUnread: number): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(INBOX_UNREAD_EVENT, { detail: { totalUnread } }));
  } catch {
    // ignore event errors
  }
}

export function sortConversationsByActivity<T extends { lastMessageAt: string | null }>(
  conversations: readonly T[],
): T[] {
  return [...conversations].sort(
    (a, b) => parseActivityTimestamp(b.lastMessageAt) - parseActivityTimestamp(a.lastMessageAt),
  );
}

/** The conversations that wait for a reply, longest wait first. */
export function waitingConversations<T extends { waitingSince: string | null }>(conversations: readonly T[]): T[] {
  return conversations
    .filter(({ waitingSince }) => waitingSince)
    .sort((a, b) => parseActivityTimestamp(a.waitingSince) - parseActivityTimestamp(b.waitingSince));
}

export const MINE = 'mine';
export const UNASSIGNED = 'unassigned';

/** `choice` is 'all', MINE, UNASSIGNED or the ID of an employee. */
export function isAssignedAs(assigneeId: string | null, choice: string, userId: string | undefined): boolean {
  if (choice === 'all') return true;
  if (choice === UNASSIGNED) return !assigneeId;
  return assigneeId === (choice === MINE ? userId : choice);
}

const FILE_NAMES: Record<string, string> = { image: 'صورة', video: 'فيديو', audio: 'تسجيل صوتي', document: 'مستند' };

/** What the list of conversations shows of a message. */
export function messageSnippet(contentType: string, content: string): string {
  return FILE_NAMES[contentType] || content;
}

/** Adds a message in its place. It may already be there: it also arrives through the live connection. */
export function orderedMessages<T extends { id: string; createdAt: string }>(list: readonly T[], message: T): T[] {
  if (list.some(({ id }) => id === message.id)) return [...list];
  const after = list.findIndex(({ createdAt }) => Date.parse(createdAt) > Date.parse(message.createdAt));
  return after === -1 ? [...list, message] : [...list.slice(0, after), message, ...list.slice(after)];
}
