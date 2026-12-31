import { createHash } from 'node:crypto';
import { MediaState, MessageContentType, MessageDirection, MessageStatus } from '../modules/inbox/entities/message.entity';
import type { Old } from './source';

/** Any ID of the old database; also one that is missing, which then fits no record. */
export const idOf = (value: any): string => String(value);
export const optionalId = (value: any): string | null => (value ? String(value) : null);

/** An ID that is the same each time for the same words. */
export const derivedId = (...words: string[]): string => createHash('sha256').update(words.join(':')).digest('hex').slice(0, 24);

export const cut = (value: unknown, length: number): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, length) : null;
};

/** How v2 writes the address of a contact, or null for groups and channels. */
export function addressOf({ waId = '', phoneE164, lid, isGroup }: Old): string | null {
  if (isGroup) return null;
  const phone = /^(\d{5,16})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(waId)?.[1] ?? /^\+?(\d{5,16})$/.exec(phoneE164 ?? '')?.[1];
  if (phone) return `+${phone}`;
  const hidden = /^(\d+)(?::\d+)?@lid$/.exec(waId.endsWith('@lid') ? waId : lid ?? '')?.[1];
  return hidden ? `lid:${hidden}` : null;
}

/** WhatsApp statuses, channels, broadcast lists and WhatsApp's own account (number 0) are kept like contacts, but nobody can be reached there. */
export const isNoPerson = ({ waId = '' }: Old): boolean => /@(?:broadcast|newsletter)$|^0@/.test(waId);

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'video/mp4': '.mp4', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'application/pdf': '.pdf',
};

/** The name of a copied file under `media/`. It is the same each time, so that a file is copied once. */
export function mediaFileOf({ _id, mimeType = '', fileName = '' }: Old): string {
  const own = /\.[a-z0-9]{1,8}$/.exec(String(fileName).toLowerCase())?.[0];
  return `old-${idOf(_id)}${EXTENSIONS[String(mimeType).split(';')[0].trim().toLowerCase()] ?? own ?? '.bin'}`;
}

const lines = (...values: (string | null | undefined)[]) => values.filter(Boolean).join('\n');

const FILE_TYPES: Record<string, MessageContentType> = {
  image: MessageContentType.IMAGE, sticker: MessageContentType.IMAGE, video: MessageContentType.VIDEO,
  audio: MessageContentType.AUDIO, voice: MessageContentType.AUDIO, document: MessageContentType.DOCUMENT,
};
/** Kinds that v2 does not keep either when it receives them. */
export const HIDDEN_TYPES = ['reaction', 'poll_vote', 'system'];
export const DELETED_TEXT = 'تم حذف هذه الرسالة';

/** The words of a message, as v2 writes them when it receives one. */
export function textOf(message: Old): string {
  const { type, text, caption, location, contacts, poll, interactive, template } = message;
  if (message.revokedAt) return DELETED_TEXT;
  if (type in FILE_TYPES) return caption ?? text ?? '';
  if (type === 'location' && location)
    return lines('📍 موقع', location.name, location.address, `https://maps.google.com/?q=${location.lat},${location.lng}`);
  if (type === 'contacts' && contacts?.length)
    return lines(...contacts.map(({ name, phones }: Old) => `👤 ${[name, ...(phones ?? [])].filter(Boolean).join(' ')}`));
  if (type === 'poll' && poll) return lines(`📊 ${poll.question ?? ''}`, ...(poll.options ?? []).map((option: Old) => `- ${option.text}`));
  return text || caption || lines(interactive?.title, interactive?.body) || interactive?.selectedTitle || template?.body
    || template?.selectedTitle || (type === 'text' ? '' : '[رسالة من نوع لا يدعمه النظام، افتحها من الهاتف]');
}

export const NOT_SENT = 'لم تُرسل قبل الانتقال إلى النظام الجديد';

/** `media` is the record of its file, and `copied` says whether that file is here. */
export function messageOf(message: Old, media: Old | undefined, copied: boolean) {
  const isOut = message.direction === 'out';
  const isDeleted = Boolean(message.revokedAt);
  const isFile = message.type in FILE_TYPES && !isDeleted;
  // Whatever still waits would be sent by the engine of v2, perhaps days later.
  const isWaiting = isOut && message.status === 'pending' && !isDeleted;
  return {
    whatsapp_account_id: idOf(message.accountId),
    direction: isOut ? MessageDirection.OUTBOUND : MessageDirection.INBOUND,
    content_type: isFile ? FILE_TYPES[message.type] : MessageContentType.TEXT,
    content: textOf(message),
    status: !isOut ? MessageStatus.DELIVERED : isWaiting ? MessageStatus.FAILED
      : isDeleted && message.status === 'pending' ? MessageStatus.SENT : (message.status as MessageStatus),
    error: isWaiting ? NOT_SENT : isOut && message.status === 'failed' ? 'تعذر إرسال الرسالة' : null,
    whatsapp_message_id: message.waMessageId as string,
    created_at: message.timestamp as Date,
    ...(isFile && {
      media_state: copied ? MediaState.READY : MediaState.FAILED,
      media_file: copied && media ? mediaFileOf(media) : null,
      media_name: cut(media?.fileName, 255),
      media_mime: cut(media?.mimeType, 150),
    }),
  };
}
