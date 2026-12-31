import { proto, type WAMessage } from '@whiskeysockets/baileys';
import { contentOf } from './normalize-message';

const read = (message: proto.IMessage) =>
  contentOf({ key: { remoteJid: '1@s.whatsapp.net', id: 'ID', fromMe: false }, message } as WAMessage);
const image = { mimetype: 'image/png', mediaKey: Buffer.from('key'), directPath: '/p', fileLength: 5, caption: 'look' };

describe('reading WhatsApp messages', () => {
  it.each<[string, proto.IMessage, string]>([
    ['plain text', { conversation: 'hi' }, 'hi'],
    ['a reply', { extendedTextMessage: { text: 'hi' } }, 'hi'],
    ['a disappearing message', { ephemeralMessage: { message: { conversation: 'hi' } } }, 'hi'],
    ['a chosen button', { buttonsResponseMessage: { selectedDisplayText: 'Yes' } }, 'Yes'],
    ['a chosen list row', { listResponseMessage: { title: 'Row' } }, 'Row'],
    ['a location', { locationMessage: { degreesLatitude: 1.5, degreesLongitude: 2, name: 'Home' } }, '📍 موقع\nHome\nhttps://maps.google.com/?q=1.5,2'],
    ['a contact', { contactMessage: { displayName: 'Ali', vcard: 'TEL;type=CELL;waid=1:+1 313\nEND' } }, '👤 Ali +1 313'],
    ['a poll', { pollCreationMessageV3: { name: 'When?', options: [{ optionName: 'Now' }] } }, '📊 When?\n- Now'],
    ['an edited message', { protocolMessage: { type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, editedMessage: { conversation: 'new' } } }, '✏️ تعديل رسالة سابقة: new'],
  ])('reads %s', (_, message, text) => {
    expect(read(message)).toEqual({ type: 'text', text });
  });

  it('describes files, with what is needed to fetch them', () => {
    expect(read({ viewOnceMessageV2: { message: { imageMessage: image } } })).toEqual({
      type: 'image', text: 'look',
      media: {
        kind: 'image', mime: 'image/png', name: undefined, size: 5, key: Buffer.from('key').toString('base64'), path: '/p', url: undefined,
        message: { jid: '1@s.whatsapp.net', id: 'ID', fromMe: false },
      },
    });
    const file = { mediaKey: Buffer.from('key') };
    expect(read({ audioMessage: { ...file, ptt: true } })).toMatchObject({ type: 'audio', media: { mime: 'audio/ogg' } });
    expect(read({ stickerMessage: file })).toMatchObject({ type: 'image', media: { kind: 'sticker', mime: 'image/webp' } });
    expect(read({ videoMessage: file })).toMatchObject({ type: 'video' });
    expect(read({ documentWithCaptionMessage: { message: { documentMessage: { ...file, fileName: 'a.pdf', caption: 'c' } } } }))
      .toMatchObject({ type: 'document', text: 'c', media: { name: 'a.pdf' } });
  });

  it.each<[string, proto.IMessage]>([
    ['reactions', { reactionMessage: { text: '👍' } }],
    ['deletions', { protocolMessage: { type: proto.Message.ProtocolMessage.Type.REVOKE } }],
    ['votes', { pollUpdateMessage: {} }],
    ['key changes', { senderKeyDistributionMessage: {}, messageContextInfo: {} }],
    ['empty messages', { messageContextInfo: {} }],
  ])('leaves out %s', (_, message) => {
    expect(read(message)).toBeNull();
  });

  it('says so when it cannot show a message', () => {
    expect(read({ orderMessage: {} })?.text).toContain('لا يدعمه');
    expect(contentOf({ key: { id: 'x' } } as WAMessage)).toBeNull();
  });
});
