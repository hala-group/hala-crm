import { apiDownloadBlob, apiRequest } from './client';
import {
  formatArabicDateTime,
  formatArabicTime,
  formatInboxRelativeTime,
} from '../utils/format';
import { sortConversationsByActivity } from '../utils/inbox';
import type { WhatsAppLabel } from '../utils/labels';
import { isHiddenNumber } from '../utils/whatsapp';

export interface ConversationItem {
  id: string;
  domainId: string;
  contactName: string;
  hasContactName: boolean;
  phone: string;
  city: string;
  /** Two-letter code. */
  country: string;
  lastMessage: string;
  lastMessageAt: string | null;
  timeLabel: string;
  lastMessageDirection: 'incoming' | 'outgoing' | null;
  lastMessageStatus: string | null;
  /** Time of the customer's first message without a reply; empty when nothing waits. */
  waitingSince: string | null;
  unreadCountRaw?: number;
  whatsappAccountId: string | null;
  customerId: string | null;
  leadId: string | null;
  /** The responsible employee. Everyone else can still open the conversation. */
  assigneeId: string | null;
  assigneeName: string;
  /** The lead can still be worked on. */
  hasOpenLead: boolean;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  content: string;
  contentType: string;
  direction: 'incoming' | 'outgoing';
  createdAt: string;
  timeLabel: string;
  fullDateLabel: string;
  status: string;
  /** The employee who sent it from the CRM; empty when that is not known. */
  senderName: string | null;
  /** Why it was not sent. */
  error: string | null;
  mediaState: 'pending' | 'ready' | 'failed' | null;
  mediaName: string | null;
  /** Only while it is not on the server: the chosen file, and the ID that keeps a repeated request from sending twice. */
  file?: File;
  clientId?: string;
}

export interface Assignee {
  id: string;
  name: string;
}

export interface RawConversation {
  id: string;
  domain_id: string;
  phone_number?: string;
  last_message?: string;
  last_message_at?: string | null;
  last_message_direction?: string;
  last_message_status?: string;
  /** Sent with the list only, not with live updates. */
  waiting_since?: string | null;
  unread_count?: number;
  unreadCount?: number;
  whatsapp_account_id?: string | null;
  customer_id?: string | null;
  customer?: { name?: string; city?: string; country?: string; source?: string } | null;
  assigned_to?: string | null;
  assignee?: Assignee | null;
  lead_id?: string | null;
  lead?: { name?: string; stage?: string } | null;
}

export interface RawMessage {
  id: string;
  conversation_id: string;
  /** Sent with live messages only. */
  domain_id?: string;
  direction: 'inbound' | 'outbound' | string;
  content_type?: string;
  content?: string;
  status?: string;
  sent_by_name?: string | null;
  error?: string | null;
  media_state?: MessageItem['mediaState'];
  media_name?: string | null;
  created_at: string;
}

export function mapRawConversation(c: RawConversation): ConversationItem {
  const rawName = (c.customer?.name || c.lead?.name || '').trim();
  const hasContactName = Boolean(
    rawName &&
      rawName !== 'غير معروف' &&
      rawName.toLowerCase() !== 'unknown' &&
      !isHiddenNumber(rawName) &&
      /\p{L}/u.test(rawName),
  );
  const phone = isHiddenNumber(c.phone_number) ? '' : c.phone_number || '';
  const contactName = hasContactName ? rawName : phone || (c.phone_number ? 'رقم مخفي' : 'غير معروف');
  const dir =
    c.last_message_direction === 'outbound'
      ? 'outgoing'
      : c.last_message_direction === 'inbound'
        ? 'incoming'
        : null;
  const rawUnread =
    typeof c.unread_count === 'number'
      ? c.unread_count
      : typeof c.unreadCount === 'number'
        ? c.unreadCount
        : undefined;

  return {
    id: String(c.id),
    domainId: c.domain_id,
    contactName,
    hasContactName,
    phone,
    city: c.customer?.city || '',
    country: c.customer?.country || '',
    lastMessage: c.last_message || '',
    lastMessageAt: c.last_message_at || null,
    timeLabel: c.last_message_at ? formatInboxRelativeTime(c.last_message_at) : 'الآن',
    lastMessageDirection: dir,
    lastMessageStatus: c.last_message_status || null,
    waitingSince: c.waiting_since !== undefined ? c.waiting_since : dir === 'incoming' ? c.last_message_at || null : null,
    unreadCountRaw: rawUnread,
    whatsappAccountId: c.whatsapp_account_id || null,
    customerId: c.customer_id || null,
    leadId: c.lead_id || null,
    assigneeId: c.assigned_to || null,
    assigneeName: c.assignee?.name || '',
    hasOpenLead: Boolean(c.lead_id) && !['converted', 'closed'].includes(c.lead?.stage || ''),
  };
}

/** Live updates carry the conversation alone, so its name and last message stay as they were. */
export function mergeRawConversation(current: ConversationItem | undefined, raw: RawConversation): ConversationItem {
  const next = mapRawConversation(raw);
  if (!current) return next;
  if (raw.customer === undefined && raw.lead === undefined) {
    const { contactName, hasContactName, city, country } = current;
    Object.assign(next, { contactName, hasContactName, city, country });
  }
  if (raw.customer_id === undefined) next.customerId = current.customerId;
  if (raw.lead_id === undefined || (raw.lead === undefined && raw.lead_id === current.leadId)) {
    const { leadId, hasOpenLead } = current;
    Object.assign(next, { leadId, hasOpenLead });
  }
  if (raw.assigned_to === undefined) next.assigneeId = current.assigneeId;
  if (raw.assignee === undefined && next.assigneeId === current.assigneeId) next.assigneeName = current.assigneeName;
  if (raw.last_message === undefined) {
    const { lastMessage, lastMessageDirection, lastMessageStatus } = current;
    Object.assign(next, { lastMessage, lastMessageDirection, lastMessageStatus });
  }
  if (raw.waiting_since === undefined) {
    if (raw.last_message === undefined) next.waitingSince = current.waitingSince;
    else if (next.lastMessageDirection === 'incoming') next.waitingSince = current.waitingSince ?? next.waitingSince;
  }
  return next;
}

export function mapRawMessage(m: RawMessage): MessageItem {
  return {
    id: String(m.id),
    conversationId: String(m.conversation_id),
    content: m.content || '',
    contentType: m.content_type || 'text',
    direction: m.direction === 'outbound' ? 'outgoing' : 'incoming',
    createdAt: m.created_at,
    timeLabel: formatArabicTime(m.created_at),
    fullDateLabel: formatArabicDateTime(m.created_at),
    status: m.status ? String(m.status).toLowerCase() : '',
    senderName: m.sent_by_name || null,
    error: m.error || null,
    mediaState: m.media_state || null,
    mediaName: m.media_name || null,
  };
}

export async function getConversations(): Promise<ConversationItem[]> {
  const res = await apiRequest<RawConversation[] | { data?: RawConversation[] }>(
    '/inbox/conversations',
    { method: 'GET' },
  );
  const list = Array.isArray(res) ? res : res?.data || [];
  return sortConversationsByActivity(list.map(mapRawConversation));
}

export async function getMessages(conversationId: string): Promise<MessageItem[]> {
  const res = await apiRequest<RawMessage[] | { data?: RawMessage[] }>(
    `/inbox/conversations/${conversationId}/messages`,
    { method: 'GET' },
  );
  const list = Array.isArray(res) ? res : res?.data || [];
  return list.map(mapRawMessage);
}

/** The reply always leaves from the number that the customer wrote to. */
export async function sendConversationMessage(
  conversationId: string,
  content: string,
  clientId: string,
): Promise<MessageItem> {
  const m = await apiRequest<RawMessage>(`/inbox/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content, client_message_id: clientId }),
  });
  return mapRawMessage(m);
}

/** Images, recordings and videos are shown as such; any other file goes as a document. */
export async function sendConversationFile(
  conversationId: string,
  file: File,
  caption: string,
  clientId: string,
): Promise<MessageItem> {
  const body = new FormData();
  body.append('client_message_id', clientId);
  if (caption) body.append('caption', caption);
  body.append('file', file);
  return mapRawMessage(await apiRequest<RawMessage>(`/inbox/conversations/${conversationId}/files`, { method: 'POST', body }));
}

export function getMessageFile(messageId: string): Promise<Blob> {
  return apiDownloadBlob(`/inbox/messages/${messageId}/media`);
}

export async function markConversationAsRead(conversationId: string): Promise<void> {
  await apiRequest(`/inbox/conversations/${conversationId}/read`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function startConversation(dto: {
  phone_number: string;
  contact_name?: string;
  content: string;
  whatsapp_account_id?: string;
}): Promise<{ conversation: ConversationItem; message: MessageItem }> {
  const res = await apiRequest<{ conversation: RawConversation; message: RawMessage }>(
    '/inbox/conversations',
    {
      method: 'POST',
      body: JSON.stringify({
        phone_number: dto.phone_number,
        contact_name: dto.contact_name || undefined,
        content: dto.content,
        whatsapp_account_id: dto.whatsapp_account_id || undefined,
      }),
    },
  );
  const conversation = mapRawConversation(res.conversation);
  const message = mapRawMessage(res.message);
  return { conversation, message };
}

export const getAssignees = (conversationId: string): Promise<{ can_change: boolean; users: Assignee[] }> =>
  apiRequest(`/inbox/conversations/${conversationId}/assignees`);

export const assignConversation = (conversationId: string, userId: string | null): Promise<{ assignee: Assignee | null }> =>
  apiRequest(`/inbox/conversations/${conversationId}/assign`, { method: 'POST', body: JSON.stringify({ user_id: userId }) });

export const getWhatsAppLabels = (): Promise<WhatsAppLabel[]> => apiRequest<WhatsAppLabel[]>('/inbox/labels');
