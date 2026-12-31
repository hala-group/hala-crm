import { apiDownloadBlob, apiRequest } from './client';
import { formatTeamMessagePreview, sortTeamConversations } from '../utils/team-chat';

export type TeamRole = 'admin' | 'sales_supervisor' | 'sales_rep' | 'tech_support';
export type TeamMessageType = 'text' | 'image' | 'file' | 'audio';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: TeamRole;
  phone?: string;
  isOnline: boolean;
  lastSeenAt?: string | null;
}

export interface TeamConversationItem {
  id: string;
  isGroup: boolean;
  title: string | null;
  memberIds: string[];
  createdById: string | null;
  otherUser: TeamMember | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  lastMessageSenderId?: string | null;
  lastMessageType?: TeamMessageType | null;
  unreadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeamMessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  senderName?: string;
  content: string;
  type: TeamMessageType;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentSize?: number;
  attachmentMime?: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
  uploadStatus?: 'failed';
}

export interface SendTeamMessagePayload {
  conversation_id: string;
  content?: string;
  type?: TeamMessageType;
  attachment_url?: string;
  attachment_name?: string;
  attachment_size?: number;
  attachment_mime?: string;
}

export interface UploadTeamAttachmentResponse {
  url: string;
  name: string;
  size: number;
  mime: string;
  type: TeamMessageType;
}

function normalizeTeamMember(raw: unknown): TeamMember {
  const m = (raw || {}) as Record<string, unknown>;
  return {
    id: String(m.id || ''),
    name: String(m.name || 'عضو فريق'),
    email: String(m.email || ''),
    role: ((m.role as TeamRole) || 'sales_rep'),
    phone: m.phone ? String(m.phone) : undefined,
    isOnline: Boolean(m.isOnline ?? m.is_online),
    lastSeenAt: (m.lastSeenAt ?? m.last_seen_at ?? null) as string | null,
  };
}

export function normalizeTeamConversation(raw: unknown): TeamConversationItem {
  const c = (raw || {}) as Record<string, unknown>;
  const rawOther = c.otherUser ?? c.other_user;
  const rawMembers = c.memberIds ?? c.member_ids;
  const rawLastMsg = (c.lastMessage ?? c.last_message) as Record<string, unknown> | undefined;
  const rawLastSenderId =
    c.lastMessageSenderId ??
    c.last_message_sender_id ??
    c.lastSenderId ??
    c.last_sender_id ??
    rawLastMsg?.senderId ??
    rawLastMsg?.sender_id ??
    null;
  const rawLastType =
    c.lastMessageType ??
    c.last_message_type ??
    rawLastMsg?.type ??
    null;

  return {
    id: String(c.id || ''),
    isGroup: Boolean(c.isGroup ?? c.is_group),
    title: (c.title ?? null) as string | null,
    memberIds: Array.isArray(rawMembers) ? rawMembers.map(String) : [],
    createdById: (c.createdById ?? c.created_by_id ?? null) as string | null,
    otherUser: rawOther ? normalizeTeamMember(rawOther) : null,
    lastMessageText: (c.lastMessageText ?? c.last_message_text ?? null) as string | null,
    lastMessageAt: (c.lastMessageAt ?? c.last_message_at ?? null) as string | null,
    lastMessageSenderId: rawLastSenderId ? String(rawLastSenderId) : null,
    lastMessageType: rawLastType ? (String(rawLastType) as TeamMessageType) : null,
    unreadCount: Number(c.unreadCount ?? c.unread_count ?? 0) || 0,
    createdAt: String(c.createdAt ?? c.created_at ?? ''),
    updatedAt: String(c.updatedAt ?? c.updated_at ?? c.createdAt ?? c.created_at ?? ''),
  };
}

export function normalizeTeamMessage(raw: unknown): TeamMessageItem {
  const m = (raw || {}) as Record<string, unknown>;
  const senderObj = m.sender as { name?: string } | undefined;
  const attachmentObj = m.attachment as Record<string, unknown> | undefined;
  const type = ((m.type as TeamMessageType) || 'text');
  const rawSize = m.attachmentSize ?? m.attachment_size ?? attachmentObj?.size;
  const parsedSize =
    rawSize !== null && rawSize !== undefined && rawSize !== '' ? Number(rawSize) : NaN;
  const attachmentSize = !Number.isNaN(parsedSize) && parsedSize > 0 ? parsedSize : undefined;

  return {
    id: String(m.id || ''),
    conversationId: String(m.conversationId ?? m.conversation_id ?? ''),
    senderId: String(m.senderId ?? m.sender_id ?? ''),
    senderName: (m.senderName ?? m.sender_name ?? senderObj?.name) as string | undefined,
    content: String(m.content || ''),
    type,
    attachmentUrl: (m.attachmentUrl ?? m.attachment_url ?? attachmentObj?.url) as
      | string
      | undefined,
    attachmentName: (m.attachmentName ?? m.attachment_name ?? attachmentObj?.name) as
      | string
      | undefined,
    attachmentSize,
    attachmentMime: (m.attachmentMime ?? m.attachment_mime ?? attachmentObj?.mime) as
      | string
      | undefined,
    isRead: Boolean(m.isRead ?? m.is_read),
    readAt: (m.readAt ?? m.read_at ?? null) as string | null,
    createdAt: String(m.createdAt ?? m.created_at ?? ''),
  };
}

export async function getTeamConversations(): Promise<TeamConversationItem[]> {
  const res = await apiRequest<unknown[]>('/team-chat/conversations', { method: 'GET' });
  const list = Array.isArray(res) ? res.map(normalizeTeamConversation) : [];
  return sortTeamConversations(list);
}

export async function openDirectTeamConversation(
  targetUserId: string,
): Promise<TeamConversationItem> {
  const res = await apiRequest<unknown>('/team-chat/conversations/direct', {
    method: 'POST',
    body: JSON.stringify({ target_user_id: targetUserId }),
  });
  return normalizeTeamConversation(res);
}

export async function createTeamGroup(
  title: string,
  memberIds: string[],
): Promise<TeamConversationItem> {
  const res = await apiRequest<unknown>('/team-chat/groups', {
    method: 'POST',
    body: JSON.stringify({ title, member_ids: memberIds }),
  });
  return normalizeTeamConversation(res);
}

export async function getTeamMessages(
  conversationId: string,
  limit = 50,
): Promise<TeamMessageItem[]> {
  const res = await apiRequest<unknown[]>(
    `/team-chat/conversations/${conversationId}/messages`,
    { method: 'GET', params: { limit } },
  );
  return Array.isArray(res) ? res.map(normalizeTeamMessage) : [];
}

export async function sendTeamMessage(
  conversationId: string,
  payload: SendTeamMessagePayload,
): Promise<TeamMessageItem> {
  const res = await apiRequest<unknown>(`/team-chat/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return normalizeTeamMessage(res);
}

export async function markTeamConversationRead(
  conversationId: string,
): Promise<{ success: boolean }> {
  return apiRequest<{ success: boolean }>(`/team-chat/conversations/${conversationId}/read`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function uploadTeamAttachment(
  file: File | Blob,
  filename?: string,
): Promise<UploadTeamAttachmentResponse> {
  const formData = new FormData();
  if (file instanceof File) {
    formData.append('file', file, file.name);
  } else {
    formData.append('file', file, filename || 'audio_record.webm');
  }
  return apiRequest<UploadTeamAttachmentResponse>('/team-chat/upload-attachment', {
    method: 'POST',
    body: formData,
  });
}

/** The file of a message. It opens only for members of the conversation, so it needs the session. */
export function getTeamAttachment(messageId: string): Promise<Blob> {
  return apiDownloadBlob(`/team-chat/messages/${messageId}/attachment`);
}

export async function saveTeamAttachmentToFiles(
  messageId: string,
): Promise<{ success: boolean; fileId: string; displayName: string; message: string }> {
  return apiRequest<{ success: boolean; fileId: string; displayName: string; message: string }>(
    `/team-chat/messages/${messageId}/save-to-files`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export async function getTeamMembers(): Promise<TeamMember[]> {
  const res = await apiRequest<unknown[]>('/team-chat/members', { method: 'GET' });
  return Array.isArray(res) ? res.map(normalizeTeamMember) : [];
}

export { formatTeamMessagePreview };
