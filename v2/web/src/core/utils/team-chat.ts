export type TeamRoleType = 'admin' | 'sales_supervisor' | 'sales_rep' | 'tech_support' | string;
export type TeamConversationScope = 'all' | 'direct' | 'groups';

export const TEAM_CHAT_UNREAD_EVENT = 'hala:team-chat-unread-updated';

export function getTeamRoleLabel(role?: TeamRoleType): string {
  switch ((role || '').toLowerCase()) {
    case 'admin':
      return 'مدير النظام';
    case 'sales_supervisor':
      return 'مشرف مبيعات';
    case 'sales_rep':
      return 'موظف مبيعات';
    case 'tech_support':
      return 'دعم فني';
    default:
      return 'عضو فريق';
  }
}

export function formatTeamFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export type TeamAttachmentKind = 'excel' | 'pdf' | 'doc' | 'zip' | 'audio' | 'image' | 'file';

export function getTeamAttachmentKind(mime?: string, name?: string): TeamAttachmentKind {
  const lowerName = (name || '').toLowerCase();
  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') || lowerName.endsWith('.csv')) {
    return 'excel';
  }
  if (lowerName.endsWith('.pdf')) return 'pdf';
  if (lowerName.endsWith('.doc') || lowerName.endsWith('.docx')) return 'doc';
  if (lowerName.endsWith('.zip') || lowerName.endsWith('.rar')) return 'zip';
  if (mime?.startsWith('audio/')) return 'audio';
  if (mime?.startsWith('image/')) return 'image';
  return 'file';
}

export interface SharedCrmItem {
  kind: 'order' | 'lead';
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
}

const CRM_SHARE_PREFIX = '[[CRM_SHARE:';
const CRM_SHARE_SUFFIX = ']]';

export function encodeTeamShareToken(item: SharedCrmItem): string {
  return `${CRM_SHARE_PREFIX}${JSON.stringify(item)}${CRM_SHARE_SUFFIX}`;
}

export function parseTeamMessageContent(content: string | null | undefined): {
  text: string;
  sharedItems: SharedCrmItem[];
} {
  const raw = String(content || '');
  const sharedItems: SharedCrmItem[] = [];

  const text = raw
    .replace(/\[\[CRM_SHARE:([\s\S]*?)\]\]/g, (_, jsonStr: string) => {
      try {
        const parsed = JSON.parse(jsonStr) as Partial<SharedCrmItem>;
        if (
          parsed &&
          (parsed.kind === 'order' || parsed.kind === 'lead') &&
          parsed.id &&
          parsed.title
        ) {
          sharedItems.push({
            kind: parsed.kind,
            id: String(parsed.id),
            title: String(parsed.title),
            subtitle: String(parsed.subtitle || ''),
            badge: parsed.badge ? String(parsed.badge) : undefined,
          });
        }
      } catch {
        // ignore malformed token
      }
      return '';
    })
    .trim();

  return { text, sharedItems };
}

export function formatTeamMessagePreview(msg: {
  content?: string | null;
  type?: string | null;
  attachmentName?: string | null;
}): string {
  const { text, sharedItems } = parseTeamMessageContent(msg.content);
  if (text) return text;
  if (sharedItems.length > 0) {
    const first = sharedItems[0];
    return first.kind === 'order'
      ? `مشاركة طلب: ${first.title}`
      : `مشاركة عميل: ${first.title}`;
  }
  if (msg.attachmentName && msg.attachmentName.trim()) {
    return msg.attachmentName.trim();
  }
  if (msg.type === 'image') return 'صورة';
  if (msg.type === 'audio') return 'رسالة صوتية';
  if (msg.type === 'file') return 'ملف مرفق';
  return '';
}

export function isAttachmentPreviewText(
  text: string | null | undefined,
  type?: string | null,
): boolean {
  if (type === 'file' || type === 'image' || type === 'audio') return true;
  const clean = (text || '').trim();
  if (!clean) return false;
  if (clean === 'ملف مرفق' || clean === 'صورة' || clean === 'رسالة صوتية') return true;
  return /\.(xlsx?|xls|csv|pdf|docx?|pptx?|zip|rar|png|jpe?g|webp|gif|mp3|wav|ogg|webm)$/i.test(
    clean,
  );
}

export interface ComposerTriggerMatch {
  trigger: '@' | '#';
  query: string;
  startIndex: number;
  endIndex: number;
}

export function detectComposerTrigger(
  text: string,
  cursorPos: number,
): ComposerTriggerMatch | null {
  const beforeCursor = text.slice(0, Math.max(0, cursorPos));
  const match = beforeCursor.match(/(?:^|\s)([@#])([^\s@#]*)$/);
  if (!match || match.index === undefined) return null;
  const full = match[0];
  const trigger = match[1] as '@' | '#';
  const query = match[2] || '';
  const offsetInMatch = full.indexOf(trigger);
  const startIndex = match.index + offsetInMatch;
  return {
    trigger,
    query,
    startIndex,
    endIndex: cursorPos,
  };
}

export interface TeamConvFilterable {
  id: string;
  isGroup?: boolean;
  title?: string | null;
  otherUser: { name: string; role?: string } | null;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  updatedAt?: string | null;
  createdAt?: string | null;
  unreadCount: number;
}

export function sortTeamConversations<T extends TeamConvFilterable>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    const tA = Date.parse(a.lastMessageAt || a.updatedAt || a.createdAt || '') || 0;
    const tB = Date.parse(b.lastMessageAt || b.updatedAt || b.createdAt || '') || 0;
    return tB - tA;
  });
}

export function filterTeamConversations<T extends TeamConvFilterable>(
  list: readonly T[],
  options: {
    query: string;
    scope: TeamConversationScope;
    unreadOnly: boolean;
  },
): T[] {
  const q = options.query.trim().toLowerCase();
  return list.filter((c) => {
    if (options.scope === 'direct' && c.isGroup) return false;
    if (options.scope === 'groups' && !c.isGroup) return false;
    if (options.unreadOnly && (c.unreadCount || 0) <= 0) return false;
    if (!q) return true;

    const title = (c.title || '').toLowerCase();
    const name = (c.otherUser?.name || '').toLowerCase();
    const roleLabel = getTeamRoleLabel(c.otherUser?.role).toLowerCase();
    const roleRaw = (c.otherUser?.role || '').toLowerCase();
    const text = (c.lastMessageText || '').toLowerCase();
    return (
      title.includes(q) ||
      name.includes(q) ||
      roleLabel.includes(q) ||
      roleRaw.includes(q) ||
      text.includes(q)
    );
  });
}

export function computeTotalTeamUnread(
  conversations: ReadonlyArray<{ unreadCount?: number }>,
): number {
  return conversations.reduce((sum, c) => sum + Math.max(0, c.unreadCount || 0), 0);
}

export function isSameTeamSenderAsPrevious(
  messages: ReadonlyArray<{ senderId: string; createdAt?: string }>,
  index: number,
  getDayKey?: (iso?: string) => string,
): boolean {
  if (index <= 0 || index >= messages.length) return false;
  const curr = messages[index];
  const prev = messages[index - 1];
  if (curr.senderId !== prev.senderId) return false;
  if (getDayKey && curr.createdAt && prev.createdAt) {
    return getDayKey(curr.createdAt) === getDayKey(prev.createdAt);
  }
  return true;
}

export function broadcastTeamChatUnreadCount(totalUnread: number): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(TEAM_CHAT_UNREAD_EVENT, { detail: { totalUnread } }));
  } catch {
    // ignore event errors
  }
}

/**
 * Play a gentle crystal chime notification sound using Web Audio API
 */
export function playTeamChatChime(): void {
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(880, now);
    osc1.frequency.exponentialRampToValueAtTime(1320, now + 0.15);
    gain1.gain.setValueAtTime(0.15, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.5);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(1760, now + 0.08);
    gain2.gain.setValueAtTime(0.08, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.08);
    osc2.stop(now + 0.6);
  } catch {
    // AudioContext may require user interaction; ignore silently
  }
}

/**
 * Browser MediaRecorder wrapper for recording team chat voice notes.
 */
export class VoiceNoteRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private stream: MediaStream | null = null;

  async start(): Promise<void> {
    this.audioChunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    let mimeType = 'audio/webm';
    if (!MediaRecorder.isTypeSupported('audio/webm')) {
      if (MediaRecorder.isTypeSupported('audio/ogg')) {
        mimeType = 'audio/ogg';
      } else if (MediaRecorder.isTypeSupported('audio/mp4')) {
        mimeType = 'audio/mp4';
      } else {
        mimeType = '';
      }
    }

    const options = mimeType ? { mimeType } : undefined;
    this.mediaRecorder = new MediaRecorder(this.stream, options);

    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        this.audioChunks.push(event.data);
      }
    };

    this.mediaRecorder.start(200);
  }

  stop(): Promise<{ blob: Blob; mime: string }> {
    return new Promise((resolve, reject) => {
      if (!this.mediaRecorder) {
        reject(new Error('Recorder not initialized'));
        return;
      }

      this.mediaRecorder.onstop = () => {
        const mime = this.mediaRecorder?.mimeType || 'audio/webm';
        const blob = new Blob(this.audioChunks, { type: mime });
        this.cleanup();
        resolve({ blob, mime });
      };

      this.mediaRecorder.stop();
    });
  }

  cancel(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    this.cleanup();
  }

  private cleanup(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.audioChunks = [];
    this.mediaRecorder = null;
  }
}
