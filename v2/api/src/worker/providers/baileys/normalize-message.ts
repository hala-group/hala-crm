import { extractMessageContent, proto, type DownloadableMessage, type WAMessage } from '@whiskeysockets/baileys';
import { MessageContentType } from '../../../modules/inbox/entities/message.entity';
import type { MediaSource, ReceivedMessage } from '../whatsapp-provider';

type MediaFields = DownloadableMessage & {
  mimetype?: string | null;
  fileName?: string | null;
  fileLength?: number | { toString(): string } | null;
};
type Content = Pick<ReceivedMessage, 'type' | 'text' | 'media'>;

const { Type: ProtocolType } = proto.Message.ProtocolMessage;
const defaultMimes: Record<MediaSource['kind'], string> = {
  image: 'image/jpeg', video: 'video/mp4', audio: 'audio/ogg', document: 'application/octet-stream', sticker: 'image/webp',
};
const typeOf: Record<MediaSource['kind'], MessageContentType> = {
  image: MessageContentType.IMAGE,
  video: MessageContentType.VIDEO,
  audio: MessageContentType.AUDIO,
  document: MessageContentType.DOCUMENT,
  sticker: MessageContentType.IMAGE,
};

const text = (value: string): Content => ({ type: MessageContentType.TEXT, text: value });
const lines = (...values: (string | null | undefined)[]) => values.filter(Boolean).join('\n');

/** What a message says, or null for the traffic between devices and for kinds that are not shown. */
export function contentOf(message: WAMessage): Content | null {
  const content = extractMessageContent(message.message) ?? message.message;
  if (!content) return null;

  const file = (kind: MediaSource['kind'], fields: MediaFields, caption?: string | null): Content => ({
    type: typeOf[kind],
    text: caption ?? '',
    media: {
      kind,
      mime: fields.mimetype || defaultMimes[kind],
      name: fields.fileName ?? undefined,
      size: fields.fileLength ? Number(fields.fileLength.toString()) : undefined,
      key: Buffer.from(fields.mediaKey ?? []).toString('base64'),
      path: fields.directPath ?? undefined,
      url: fields.url ?? undefined,
      message: { jid: message.key.remoteJid!, id: message.key.id!, fromMe: Boolean(message.key.fromMe) },
    },
  });

  if (typeof content.conversation === 'string') return text(content.conversation);
  if (content.extendedTextMessage) return text(content.extendedTextMessage.text ?? '');
  if (content.imageMessage) return file('image', content.imageMessage, content.imageMessage.caption);
  const video = content.videoMessage ?? content.ptvMessage;
  if (video) return file('video', video, video.caption);
  if (content.audioMessage) return file('audio', content.audioMessage);
  if (content.documentMessage) return file('document', content.documentMessage, content.documentMessage.caption);
  if (content.stickerMessage) return file('sticker', content.stickerMessage);

  const place = content.locationMessage ?? content.liveLocationMessage;
  if (place) {
    const { name, address } = content.locationMessage ?? {};
    const link = `https://maps.google.com/?q=${place.degreesLatitude ?? 0},${place.degreesLongitude ?? 0}`;
    return text(lines('📍 موقع', name, address, link));
  }
  const cards = content.contactsArrayMessage?.contacts ?? (content.contactMessage ? [content.contactMessage] : null);
  if (cards)
    return text(lines(...cards.map(({ displayName, vcard }) => {
      const phones = [...(vcard ?? '').matchAll(/TEL[^:\r\n]*:([^\r\n]+)/gi)].map(([, phone]) => phone.trim());
      return `👤 ${[displayName, ...phones].filter(Boolean).join(' ')}`;
    })));
  const poll = content.pollCreationMessage ?? content.pollCreationMessageV2 ?? content.pollCreationMessageV3;
  if (poll) return text(lines(`📊 ${poll.name ?? ''}`, ...(poll.options ?? []).map(({ optionName }) => `- ${optionName}`)));

  const reply = content.buttonsResponseMessage?.selectedDisplayText ?? content.listResponseMessage?.title
    ?? content.templateButtonReplyMessage?.selectedDisplayText ?? content.interactiveResponseMessage?.body?.text;
  if (reply) return text(reply);
  const template = content.templateMessage?.hydratedTemplate ?? content.templateMessage?.hydratedFourRowTemplate;
  const business = lines(template?.hydratedTitleText, template?.hydratedContentText)
    || lines(content.interactiveMessage?.header?.title, content.interactiveMessage?.body?.text)
    || lines(content.listMessage?.title, content.listMessage?.description)
    || lines(content.buttonsMessage?.text, content.buttonsMessage?.contentText);
  if (business) return text(business);

  const { protocolMessage } = content;
  if (protocolMessage) {
    if (protocolMessage.type !== ProtocolType.MESSAGE_EDIT) return null;
    const edited = extractMessageContent(protocolMessage.editedMessage);
    const next = edited?.conversation ?? edited?.extendedTextMessage?.text ?? edited?.imageMessage?.caption;
    return next ? text(`✏️ تعديل رسالة سابقة: ${next}`) : null;
  }
  const hidden = content.reactionMessage || content.encReactionMessage || content.pollUpdateMessage
    || content.placeholderMessage || content.senderKeyDistributionMessage || content.keepInChatMessage
    || content.pinInChatMessage || content.albumMessage;
  const isEmpty = Object.entries(content).every(([key, value]) => value == null || key === 'messageContextInfo');
  return hidden || isEmpty ? null : text('[رسالة من نوع لا يدعمه النظام، افتحها من الهاتف]');
}
