import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { type Connection, Types } from 'mongoose';
import makeWASocket, { BufferJSON, downloadContentFromMessage, initAuthCreds, proto, type AnyMessageContent, type WASocket } from '@whiskeysockets/baileys';
import { type OutgoingMessageInput, type ProviderEvent, type ProviderSendRequest } from '@hala/shared';
import { type EncryptedAuthStateStore } from './auth-state.store.js';
import { BaileysProvider } from './baileys.provider.js';

vi.mock('@whiskeysockets/baileys', async importOriginal => ({
  ...await importOriginal<typeof import('@whiskeysockets/baileys')>(),
  default: vi.fn(),
  fetchLatestWaWebVersion: vi.fn().mockResolvedValue({ version: [2, 3000, 1059582802], isLatest: true }),
  downloadContentFromMessage: vi.fn()
}));

const lidMapping = (lid: string | null) => ({ lidMapping: { getLIDForPN: vi.fn().mockResolvedValue(lid) } });

it('persists a decoded history event while the raw download is still open', async () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const auth = { load: vi.fn().mockResolvedValue({ state: { creds: initAuthCreds(), keys: { get: vi.fn(), set: vi.fn() } },
    saveCreds: vi.fn() }) };
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore);
  const ev = new EventEmitter();
  const stream = new PassThrough();
  vi.mocked(makeWASocket).mockReturnValueOnce({ ev, end: vi.fn() } as unknown as WASocket);
  vi.mocked(downloadContentFromMessage).mockResolvedValueOnce(stream);
  const emit = vi.fn(async (_event: ProviderEvent) => {});
  const session = await provider.open(account, 1, emit);
  try {
    const config = vi.mocked(makeWASocket).mock.lastCall?.[0];
    const syncType = proto.HistorySync.HistorySyncType.FULL;
    expect(config?.shouldSyncHistoryMessage?.({ mediaKey: new Uint8Array(32), directPath: '/test-history', syncType })).toBe(true);
    await vi.waitFor(() => expect(downloadContentFromMessage).toHaveBeenCalledOnce());
    ev.emit('messaging-history.set', { chats: [], contacts: [], syncType, messages: [{
      key: { id: 'decoded-history', remoteJid: '201234567890@s.whatsapp.net' }, message: { conversation: 'Saved' }
    }] });
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'wa.message.in', message: expect.objectContaining({ waMessageId: 'decoded-history', history: true })
    })));
    expect(stream.destroyed).toBe(false);
  } finally {
    await session.close();
  }
});

it('imports different chats concurrently while preserving each chat message order', async () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const auth = { load: vi.fn().mockResolvedValue({ state: { creds: initAuthCreds(), keys: { get: vi.fn(), set: vi.fn() } },
    saveCreds: vi.fn() }) };
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore);
  const ev = new EventEmitter();
  vi.mocked(makeWASocket).mockReturnValueOnce({ ev, end: vi.fn() } as unknown as WASocket);
  const processed: string[] = [];
  let releaseFirst = () => {};
  const firstMessage = new Promise<void>(resolve => { releaseFirst = resolve; });
  const emit = vi.fn(async (event: ProviderEvent) => {
    if (event.type !== 'wa.message.in') return;
    processed.push(event.message.waMessageId);
    if (event.message.waMessageId === 'first-message') await firstMessage;
  });
  const session = await provider.open(account, 1, emit);
  try {
    ev.emit('messaging-history.set', { chats: [], contacts: [],
      syncType: proto.HistorySync.HistorySyncType.FULL, messages: [
        { key: { id: 'first-message', remoteJid: '201111111111@s.whatsapp.net' }, message: { conversation: 'First' } },
        { key: { id: 'second-message', remoteJid: '201111111111@s.whatsapp.net' }, message: { conversation: 'Second' } },
        { key: { id: 'other-chat-message', remoteJid: '202222222222@s.whatsapp.net' }, message: { conversation: 'Other chat' } }
      ] });
    await vi.waitFor(() => expect(processed).toContain('other-chat-message'));
    expect(processed).toEqual(['first-message', 'other-chat-message']);
    releaseFirst();
    await vi.waitFor(() => expect(processed).toContain('second-message'));
    expect(processed.indexOf('first-message')).toBeLessThan(processed.indexOf('second-message'));
  } finally {
    releaseFirst();
    await session.close();
  }
});

it('resyncs saved phone contacts when an existing WhatsApp session opens', async () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const creds = initAuthCreds();
  creds.me = { id: '201234567890@s.whatsapp.net', name: 'Hala CRM' };
  const auth = { load: vi.fn().mockResolvedValue({ state: { creds, keys: { get: vi.fn(), set: vi.fn() } },
    saveCreds: vi.fn() }) };
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore, undefined, undefined, 1);
  const ev = new EventEmitter();
  const resyncAppState = vi.fn().mockResolvedValue(undefined);
  const socket = { ev, end: vi.fn(), resyncAppState,
    groupFetchAllParticipating: vi.fn().mockResolvedValue({}) } as unknown as WASocket;
  vi.mocked(makeWASocket).mockReturnValueOnce(socket);
  const emit = vi.fn(async (_event: ProviderEvent) => {});
  const session = await provider.open(account, 1, emit);
  try {
    ev.emit('connection.update', { connection: 'open' });
    await vi.waitFor(() => expect(resyncAppState).toHaveBeenCalledWith(['critical_unblock_low'], false));

    ev.emit('contacts.upsert', [{ id: '201111111111@s.whatsapp.net', name: 'الاسم المحفوظ في الهاتف' }]);
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      type: 'wa.contact', contact: expect.objectContaining({ name: 'الاسم المحفوظ في الهاتف' })
    })));
  } finally {
    await session.close();
  }
});

it('imports existing labels once, only after they are stored, and holds back a retry after a failure', async () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const creds = initAuthCreds();
  creds.me = { id: '201234567890@s.whatsapp.net', name: 'Hala CRM' };
  let position: unknown = { version: 9 }; let imported = false; let sync = 'fails';
  const keys = {
    get: vi.fn(async (_type: string, ids: string[]) => position ? { [ids[0]!]: position } : {}),
    set: vi.fn(async (data: { 'app-state-sync-version'?: { regular?: unknown } }) => { position = data['app-state-sync-version']?.regular; }) };
  const auth = { load: vi.fn(async () => ({ state: { creds, keys }, saveCreds: vi.fn() })) };
  const updateOne = vi.fn(async () => { imported = true; });
  const connection = { db: { collection: () => ({ findOne: async () => imported ? {} : null, updateOne,
    find: () => ({ project: () => ({ toArray: async () => [] }), toArray: async () => [] }) }) } } as unknown as Connection;
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore, connection, undefined, 1, 25);
  const emitted: ProviderEvent[] = [];
  const connect = async (check: (resync: ReturnType<typeof vi.fn>) => Promise<void>) => {
    const ev = new EventEmitter();
    const resyncAppState = vi.fn(async ([name]: string[]) => {
      if (name !== 'regular' || sync === 'fails') return;
      expect(position).toBeFalsy();
      ev.emit('labels.edit', { id: '1', name: 'VIP', color: 2, deleted: false, type: 5 });
      for (const type of ['add', 'remove']) ev.emit('labels.association', { type, association: {
        type: 'label_jid', chatId: '201111111111@s.whatsapp.net', labelId: '1' } });
      ev.emit('labels.association', { type: 'add', association: { type: 'label_message', chatId: '201111111111@s.whatsapp.net', messageId: 'm', labelId: '1' } });
      position = { version: 10 };
    });
    vi.mocked(makeWASocket).mockReturnValueOnce({ ev, end: vi.fn(), resyncAppState, groupFetchAllParticipating: vi.fn().mockResolvedValue({}) } as unknown as WASocket);
    const session = await provider.open(account, 1, async event => {
      if (!event.type.startsWith('wa.label')) return;
      // The first event is the slowest, so events stored side by side would arrive out of order.
      // It also outlasts the time limit, which covers only the read.
      await new Promise(resolve => { setTimeout(resolve, event.type === 'wa.label' ? 60 : 1); });
      expect(updateOne).not.toHaveBeenCalled();
      emitted.push(event);
    });
    try { ev.emit('connection.update', { connection: 'open' }); await check(resyncAppState); } finally { await session.close(); }
  };
  await connect(async resync => {
    await vi.waitFor(() => expect(resync).toHaveBeenCalledWith(['regular'], false));
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(updateOne).not.toHaveBeenCalled();
  });
  sync = 'works';
  // Reconnecting soon after a failure does not ask again.
  await connect(async resync => {
    await vi.waitFor(() => expect(resync).toHaveBeenCalledWith(['critical_unblock_low'], false));
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(resync).not.toHaveBeenCalledWith(['regular'], false);
  });
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60_000 });
  try { await connect(async () => { await vi.waitFor(() => expect(updateOne).toHaveBeenCalledOnce()); }); }
  finally { vi.useRealTimers(); }
  expect(emitted).toEqual([
    expect.objectContaining({ type: 'wa.label', label: expect.objectContaining({ id: '1', name: 'VIP', color: 2, type: 5, deleted: false }) }),
    expect.objectContaining({ type: 'wa.label.chat', labelId: '1', chatId: '201111111111@s.whatsapp.net', labeled: true }),
    expect.objectContaining({ type: 'wa.label.chat', labeled: false })
  ]);
  await connect(async resync => {
    await vi.waitFor(() => expect(resync).toHaveBeenCalled());
    await new Promise(resolve => { setTimeout(resolve, 20); });
    expect(resync).not.toHaveBeenCalledWith(['regular'], false);
  });
});

it('syncs saved state for one number at a time, and not for a connection that closed first', async () => {
  const creds = initAuthCreds();
  creds.me = { id: '201234567890@s.whatsapp.net', name: 'Hala CRM' };
  const auth = { load: vi.fn(async () => ({ state: { creds, keys: { get: vi.fn(), set: vi.fn() } }, saveCreds: vi.fn() })) };
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore, undefined, undefined, 30);
  const emitted: string[] = [];
  const start = async (work: () => Promise<void>) => {
    const ev = new EventEmitter();
    const resync = vi.fn(work);
    vi.mocked(makeWASocket).mockReturnValueOnce({ ev, end: vi.fn(), resyncAppState: resync,
      groupFetchAllParticipating: vi.fn().mockResolvedValue({}) } as unknown as WASocket);
    const session = await provider.open({ id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() }, 1,
      async event => { if (event.type === 'wa.contact') emitted.push(event.contact.id); });
    ev.emit('connection.update', { connection: 'open' });
    return { ev, resync, session };
  };
  const dropped = await start(async () => {});
  await dropped.session.close();
  // The first number never finishes; closing it must let the next one start.
  const first = await start(() => new Promise(() => {}));
  await vi.waitFor(() => expect(first.resync).toHaveBeenCalledOnce());
  const second = await start(async () => {});
  await new Promise(resolve => { setTimeout(resolve, 80); });
  expect(second.resync).not.toHaveBeenCalled();
  await first.session.close();
  await vi.waitFor(() => expect(second.resync).toHaveBeenCalledOnce());
  expect(dropped.resync).not.toHaveBeenCalled();
  const contacts = Array.from({ length: 120 }, (_, index) => ({ id: `${index}@s.whatsapp.net`, name: 'x' }));
  second.ev.emit('contacts.upsert', contacts);
  await vi.waitFor(() => expect(emitted).toEqual(contacts.map(contact => contact.id)));
  await second.session.close();
});

it('replays recently accepted history notifications one batch at a time', async () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const creds = initAuthCreds();
  const acceptedIds = ['first-notification', 'second-notification'];
  creds.processedHistoryMessages = acceptedIds.map(id => ({ key: { id }, messageTimestamp: 1_700_000_000 }));
  const auth = { load: vi.fn().mockResolvedValue({ state: { creds, keys: { get: vi.fn(), set: vi.fn() } },
    saveCreds: vi.fn() }) };
  const syncType = proto.HistorySync.HistorySyncType.FULL;
  const notification = (id: string, text: string) => {
    const inline = deflateSync(proto.HistorySync.encode({ syncType,
      conversations: [{ id: '201234567890@s.whatsapp.net', messages: [
        { message: { key: { id }, message: { conversation: text } } }
      ] }]
    }).finish());
    return { raw: JSON.stringify({ protocolMessage: { historySyncNotification: { syncType,
      initialHistBootstrapInlinePayload: inline } } }, BufferJSON.replacer) };
  };
  const accountLookup = vi.fn().mockResolvedValue({ _id: new Types.ObjectId(account.id) });
  const readSecondNotification = vi.fn();
  const find = vi.fn().mockReturnValue({ *sort() {
    yield notification('first-history-message', 'Recovered first');
    readSecondNotification();
    yield notification('second-history-message', 'Recovered second');
  } });
  const connection = { db: { collection: (name: string) => name === 'whatsapp_accounts'
    ? { findOne: accountLookup } : { find, updateOne: vi.fn() } } } as unknown as Connection;
  const provider = new BaileysProvider(auth as unknown as EncryptedAuthStateStore, connection);
  vi.mocked(makeWASocket).mockReturnValueOnce({ ev: new EventEmitter(), end: vi.fn() } as unknown as WASocket);
  let allowFirstWrite = () => {};
  const firstWrite = new Promise<void>(resolve => { allowFirstWrite = resolve; });
  const emit = vi.fn(async (event: ProviderEvent) => {
    if (event.type === 'wa.message.in' && event.message.waMessageId === 'first-history-message') await firstWrite;
  });
  const session = await provider.open(account, 1, emit);
  const syncing = provider.syncHistory(account, []);
  try {
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'wa.message.in',
      message: expect.objectContaining({ waMessageId: 'first-history-message', text: 'Recovered first', history: true }) })));
    expect(readSecondNotification).not.toHaveBeenCalled();
    allowFirstWrite();
    await syncing;
    expect(accountLookup).toHaveBeenCalledWith({ _id: new Types.ObjectId(account.id), tenantId: new Types.ObjectId(account.tenantId) },
      { projection: { _id: 1 } });
    expect(find).toHaveBeenCalledWith({ accountId: new Types.ObjectId(account.id),
      id: { $in: acceptedIds }, createdAt: { $gte: expect.any(Date) } }, { projection: { raw: 1 } });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'wa.message.in',
      message: expect.objectContaining({ waMessageId: 'second-history-message', text: 'Recovered second', history: true }) }));
  } finally {
    allowFirstWrite();
    await session.close();
  }
});

describe('BaileysProvider recipient lookup', () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  const request: ProviderSendRequest = { jid: '201234567890@s.whatsapp.net', input: {
    type: 'text', text: 'Hello', accountId: account.id, to: '+201234567890', clientMessageId: crypto.randomUUID()
  } };

  it('uses the address returned by WhatsApp before sending', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ key: { id: '3EB0TEST' } });
    const onWhatsApp = vi.fn().mockResolvedValue([{ jid: '201234567891@s.whatsapp.net', exists: true }]);
    const provider = new BaileysProvider({} as EncryptedAuthStateStore);
    (provider as unknown as { sockets: Map<string, WASocket> }).sockets.set(account.id,
      { sendMessage, onWhatsApp, signalRepository: lidMapping(null) } as unknown as WASocket);
    await expect(provider.send(account, request)).resolves.toBe('3EB0TEST');
    expect(onWhatsApp).toHaveBeenCalledWith(request.jid);
    expect(sendMessage).toHaveBeenCalledWith('201234567891@s.whatsapp.net', expect.any(Object), expect.any(Object));
  });

  it.each(['98765432101234', '98765432101234@lid', '98765432101234:2@lid'])(
    'uses the WhatsApp LID and publishes its phone mapping for %s', async lid => {
      const sendMessage = vi.fn().mockResolvedValue({ key: { id: '3EB0TEST' } });
      const socket = { sendMessage, onWhatsApp: vi.fn().mockResolvedValue([{ jid: request.jid, exists: true }]),
        signalRepository: lidMapping(lid) } as unknown as WASocket;
      const provider = new BaileysProvider({} as EncryptedAuthStateStore);
      const publish = vi.fn().mockResolvedValue(undefined);
      const internals = provider as unknown as {
        sockets: Map<string, WASocket>; contactPublishers: WeakMap<WASocket, typeof publish>
      };
      internals.sockets.set(account.id, socket);
      internals.contactPublishers.set(socket, publish);
      await expect(provider.send(account, request)).resolves.toBe('3EB0TEST');
      expect(publish).toHaveBeenCalledWith({ id: '98765432101234@lid', lid: '98765432101234@lid', jid: request.jid });
      expect(sendMessage).toHaveBeenCalledWith('98765432101234@lid', expect.any(Object), expect.any(Object));
      expect(publish.mock.invocationCallOrder[0]).toBeLessThan(sendMessage.mock.invocationCallOrder[0]!);
    });

  it.each([
    [[], 'RECIPIENT_NOT_REGISTERED'],
    [undefined, 'RECIPIENT_LOOKUP_FAILED']
  ])('does not send when the recipient lookup cannot confirm registration', async (result, reason) => {
    const sendMessage = vi.fn();
    const provider = new BaileysProvider({} as EncryptedAuthStateStore);
    (provider as unknown as { sockets: Map<string, WASocket> }).sockets.set(account.id,
      { sendMessage, onWhatsApp: vi.fn().mockResolvedValue(result) } as unknown as WASocket);
    await expect(provider.send(account, request)).rejects.toThrow(reason);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

describe('BaileysProvider voice messages', () => {
  it('sends voice media as an Ogg/Opus push-to-talk message', async () => {
    const accountId = new Types.ObjectId().toString();
    const tenantId = new Types.ObjectId().toString();
    const input: OutgoingMessageInput = { type: 'voice', accountId, conversationId: new Types.ObjectId().toString(),
      clientMessageId: crypto.randomUUID(), mediaId: new Types.ObjectId().toString() };
    const sendMessage = vi.fn(async (..._args: unknown[]) => ({ key: { id: 'wa-voice-id' } }));
    const provider = new BaileysProvider({} as EncryptedAuthStateStore);
    const socket = { sendMessage: sendMessage as unknown as WASocket['sendMessage'],
      onWhatsApp: vi.fn().mockResolvedValue([{ jid: '201234567890@s.whatsapp.net', exists: true }]),
      signalRepository: lidMapping(null) } as unknown as WASocket;
    (provider as unknown as { sockets: Map<string, WASocket> }).sockets.set(accountId, socket);
    const request: ProviderSendRequest = { jid: '201234567890@s.whatsapp.net', input, messageId: 'local-voice-id',
      media: Buffer.from('OggS'), mimeType: 'audio/ogg' };

    await expect(provider.send({ id: accountId, tenantId }, request)).resolves.toBe('wa-voice-id');

    expect(sendMessage).toHaveBeenCalledOnce();
    const content = sendMessage.mock.calls[0]?.[1] as AnyMessageContent;
    expect(content).toMatchObject({ mimetype: 'audio/ogg; codecs=opus', ptt: true });
    expect(content).toHaveProperty('audio');
  });

  it('caches sent messages and returns them via getMessage for retry receipts', async () => {
    const accountId = new Types.ObjectId().toString();
    const tenantId = new Types.ObjectId().toString();
    const input: OutgoingMessageInput = { type: 'voice', accountId, conversationId: new Types.ObjectId().toString(),
      clientMessageId: crypto.randomUUID(), mediaId: new Types.ObjectId().toString() };
    const fakeMessage = { audioMessage: { url: 'https://wa.media/audio', mimetype: 'audio/ogg; codecs=opus', ptt: true } };
    const sendMessage = vi.fn(async () => ({ key: { id: '3EB0VOICE1234' }, message: fakeMessage }));
    const provider = new BaileysProvider({} as EncryptedAuthStateStore);
    const socket = { sendMessage: sendMessage as unknown as WASocket['sendMessage'],
      onWhatsApp: vi.fn().mockResolvedValue([{ jid: '201234567890@s.whatsapp.net', exists: true }]),
      signalRepository: lidMapping(null) } as unknown as WASocket;
    (provider as unknown as { sockets: Map<string, WASocket> }).sockets.set(accountId, socket);

    const request: ProviderSendRequest = { jid: '201234567890@s.whatsapp.net', input, messageId: '3EB0VOICE1234',
      media: Buffer.from('OggS'), mimeType: 'audio/ogg' };

    const sentId = await provider.send({ id: accountId, tenantId }, request);
    expect(sentId).toBe('3EB0VOICE1234');

    const retrieved = await provider.getMessage(accountId, '3EB0VOICE1234', true);
    expect(retrieved).toEqual(fakeMessage);

    expect(await provider.getMessage(accountId, '3EB0VOICE1234', false)).toBeUndefined();

    const missing = await provider.getMessage(accountId, 'non-existent', true);
    expect(missing).toBeUndefined();
  });
});
