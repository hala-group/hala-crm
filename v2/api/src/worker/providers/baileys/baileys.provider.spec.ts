import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type {
  AuthenticationCreds, BinaryNode, SignalDataSet, SignalDataTypeMap, SignalKeyStore, UserFacingSocketConfig, WASocket,
} from '@whiskeysockets/baileys';
import { MessageContentType } from '../../../modules/inbox/entities/message.entity';
import type { ProviderEvent, ProviderSession, ReceivedMessage } from '../whatsapp-provider';
import type { AuthStateStore } from './auth-state.store';
import { waveformOf } from './waveform';

// Real Signal encryption runs through the real library. Only the WhatsApp server is replaced.
const wire = { url: '', socket: undefined as unknown as WASocket, receipts: [] as Record<string, string>[] };

const OWN_DEVICE = '900000000001:52@lid';
const PHONE = '900000000001@lid';
const CUSTOMER = '900000000555@lid';
const quiet = { level: 'silent', child: () => quiet, trace() {}, debug() {}, info() {}, warn() {}, error() {} };

function memoryKeys(): SignalKeyStore {
  const values = new Map<string, unknown>();
  return {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) =>
      Object.fromEntries(ids.flatMap((id) => {
        const value = values.get(`${type}:${id}`);
        return value === undefined ? [] : [[id, value as SignalDataTypeMap[T]]];
      })),
    set: async (data: SignalDataSet) => {
      for (const [type, entries] of Object.entries(data))
        for (const [id, value] of Object.entries(entries ?? {}))
          if (value == null) values.delete(`${type}:${id}`);
          else values.set(`${type}:${id}`, value);
    },
  };
}

describe('BaileysProvider', () => {
  let library: typeof import('@whiskeysockets/baileys');
  let BaileysProvider: typeof import('./baileys.provider').BaileysProvider;
  let server: Server;
  let connections: Socket[];
  let creds: AuthenticationCreds;
  let keys: SignalKeyStore;
  let session: ProviderSession;
  let events: ProviderEvent[];

  beforeAll(async () => {
    // Spec files share loaded modules, so the library is replaced for this file alone.
    vi.resetModules();
    vi.doMock('@whiskeysockets/baileys', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@whiskeysockets/baileys')>();
      return {
        ...actual,
        fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1059582802], isLatest: true }),
        default: (config: UserFacingSocketConfig) => {
          const logger: NonNullable<typeof config.logger> = {
            ...config.logger!,
            child: () => logger,
            debug: (details: unknown, text?: string) => {
              if (text === 'sending receipt for messages') wire.receipts.push((details as { attrs: Record<string, string> }).attrs);
            },
          };
          wire.socket = actual.default({ ...config, logger, waWebSocketUrl: wire.url });
          return wire.socket;
        },
      };
    });
    library = await import('@whiskeysockets/baileys');
    ({ BaileysProvider } = await import('./baileys.provider'));
  });
  afterAll(() => {
    vi.doUnmock('@whiskeysockets/baileys');
    vi.resetModules();
  });

  beforeEach(async () => {
    connections = [];
    // Its own list for each test, because a closed session may still report its end.
    const own: ProviderEvent[] = (events = []);
    wire.receipts = [];
    server = createServer();
    server.on('upgrade', (request, socket: Socket) => {
      connections.push(socket);
      socket.on('error', () => undefined);
      const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.resume();
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    wire.url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    creds = library.initAuthCreds();
    creds.me = { id: '201000000001:52@s.whatsapp.net', lid: OWN_DEVICE, name: 'Hala' };
    creds.account = {
      details: Buffer.alloc(4), accountSignatureKey: Buffer.alloc(32), accountSignature: Buffer.alloc(64), deviceSignature: Buffer.alloc(64),
    };
    creds.registered = true;
    keys = memoryKeys();
    const auth = { load: async () => ({ state: { creds, keys }, saveCreds: async () => undefined }) } as unknown as AuthStateStore;
    session = await new BaileysProvider(auth).open({ id: 'number', tenantId: 'company' }, 1, {
      emit: async (event) => void own.push(event),
      sentPayload: async () => null,
    });
    await vi.waitFor(() => expect(wire.socket.ws.isOpen).toBe(true));
  });
  afterEach(async () => {
    await session.close();
    connections.forEach((connection) => connection.destroy());
    await new Promise((resolve) => { server.close(resolve); });
  });

  const received = () => events.flatMap((event): ReceivedMessage[] => (event.type === 'message' ? [event.message] : []));

  /** Another device, able to write to ours. */
  async function remoteDevice() {
    const own = memoryKeys();
    const device = library.DEFAULT_CONNECTION_CONFIG.makeSignalRepository({
      creds: library.initAuthCreds(),
      keys: { ...own, isInTransaction: () => false, transaction: (work) => work(), transactWith: (_options, work) => work() },
    }, quiet);
    const { update, preKeys } = await library.getNextPreKeys({ creds, keys }, 1);
    Object.assign(creds, update);
    const [[id, preKey]] = Object.entries(preKeys) as [[string, (typeof preKeys)[number]]];
    await device.injectE2ESession({
      jid: OWN_DEVICE,
      session: {
        registrationId: creds.registrationId,
        identityKey: library.generateSignalPubKey(creds.signedIdentityKey.public),
        signedPreKey: {
          keyId: creds.signedPreKey.keyId,
          publicKey: library.generateSignalPubKey(creds.signedPreKey.keyPair.public),
          signature: creds.signedPreKey.signature,
        },
        preKey: { keyId: Number(id), publicKey: library.generateSignalPubKey(preKey.public) },
      },
    });
    return async (message: Parameters<typeof library.proto.Message.create>[0]): Promise<BinaryNode> => {
      const data = library.encodeWAMessage(library.proto.Message.create(message));
      const { type, ciphertext } = await device.encryptMessage({ jid: OWN_DEVICE, data });
      return { tag: 'enc', attrs: { v: '2', type }, content: Buffer.from(ciphertext) };
    };
  }
  const deliver = (attrs: Record<string, string>, content: BinaryNode) =>
    wire.socket.ws.emit('CB:message', {
      tag: 'message', attrs: { type: 'text', t: String(Math.floor(Date.now() / 1000)), offline: '0', ...attrs }, content: [content],
    });
  const fromPhone = (text: string) => ({ deviceSentMessage: { destinationJid: CUSTOMER, message: { conversation: text } } });

  it('hands over messages of customers and of the phone while the offline backlog is still open', async () => {
    await keys.set({ 'lid-mapping': { '13135550101': '900000000555', '900000000555_reverse': '13135550101' } });
    const customer = await remoteDevice();
    deliver({ id: 'IN', from: CUSTOMER, sender_pn: '13135550101@s.whatsapp.net', notify: 'Lina' }, await customer({ conversation: 'hello' }));
    const phone = await remoteDevice();
    deliver({ id: 'OUT', from: PHONE, recipient: CUSTOMER }, await phone(fromPhone('welcome')));
    // No end of the backlog is ever announced here.
    await vi.waitFor(() => expect(received()).toHaveLength(2), { timeout: 8_000 });
    const byId = Object.fromEntries(received().map((message) => [message.id, message]));
    expect(byId.IN).toMatchObject({ address: '+13135550101', outgoing: false, text: 'hello', name: 'Lina' });
    expect(byId.OUT).toMatchObject({ address: '+13135550101', outgoing: true, text: 'welcome', name: undefined });
    expect(wire.receipts.map(({ id }) => id)).toEqual(expect.arrayContaining(['IN', 'OUT']));
  }, 15_000);

  it('keeps the identity of a customer whose number is hidden', async () => {
    const phone = await remoteDevice();
    deliver({ id: 'HIDDEN', from: PHONE, recipient: CUSTOMER }, await phone(fromPhone('x')));
    await vi.waitFor(() => expect(received()).toHaveLength(1), { timeout: 8_000 });
    expect(received()[0].address).toBe('lid:900000000555');
  }, 15_000);

  it('hands over confirmed messages before it closes', async () => {
    const phone = await remoteDevice();
    deliver({ id: 'LAST', from: PHONE, recipient: CUSTOMER }, await phone(fromPhone('last')));
    await vi.waitFor(() => expect(wire.receipts).toHaveLength(1));
    await session.close();
    expect(received().map(({ id }) => id)).toEqual(['LAST']);
  });

  it('keeps reading after a message that cannot be decrypted', async () => {
    const phone = await remoteDevice();
    const broken = await phone(fromPhone('broken'));
    const bytes = broken.content as Buffer;
    bytes[bytes.length - 3] ^= 0xff;
    deliver({ id: 'BROKEN', from: PHONE, recipient: CUSTOMER }, broken);
    deliver({ id: 'READABLE', from: PHONE, recipient: CUSTOMER }, await phone(fromPhone('readable')));
    await vi.waitFor(() => expect(received()).toHaveLength(1), { timeout: 8_000 });
    expect(received()[0].id).toBe('READABLE');
  }, 15_000);

  describe('sending', () => {
    const message = { id: 'MINE', address: '+13135550101', type: MessageContentType.TEXT, text: 'hi' };
    const answer = (attrs: Record<string, string>) => wire.socket.ws.emit('CB:ack,class:message', { tag: 'ack', attrs });
    let send: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      wire.socket.onWhatsApp = async (jid: string) => [{ jid, exists: !jid.startsWith('999') }] as never;
      // The replaced server cannot answer this lookup.
      wire.socket.signalRepository.lidMapping.getLIDForPN = async () => null;
      send = vi.fn(async (_jid: string, _content: unknown, _options: unknown) => ({ message: { conversation: 'hi' } }));
      wire.socket.sendMessage = send as never;
    });

    it('ends only when WhatsApp accepts the message', async () => {
      let isDone = false;
      const sending = session.send(message).then((payload) => { isDone = true; return payload; });
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith('13135550101@s.whatsapp.net', { text: 'hi' }, { messageId: 'MINE' }));
      answer({ id: 'OTHER' });
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(isDone).toBe(false);
      answer({ id: 'MINE' });
      expect(JSON.parse(await sending)).toEqual({ conversation: 'hi' });
    });

    it('tells refusals from failures', async () => {
      const refused = async (error: string) => {
        send.mockImplementationOnce(async () => { answer({ id: 'MINE', error }); return { message: {} }; });
        return session.send(message).catch((failure) => failure);
      };
      expect(await refused('463')).toMatchObject({ reason: 'rejected' });
      expect((await refused('500')).reason).toBeUndefined();
      await expect(session.send({ ...message, address: '+9990000000' })).rejects.toMatchObject({ reason: 'not_on_whatsapp' });
      await expect(session.send({ ...message, type: MessageContentType.IMAGE })).rejects.toMatchObject({ reason: 'file_missing' });
    });

    it('sends recordings as voice notes and other files by their kind', async () => {
      const bytes = Buffer.from('x');
      const sent = async (type: MessageContentType, mime: string) => {
        send.mockImplementationOnce(async () => { answer({ id: 'MINE' }); return { message: {} }; });
        await session.send({ ...message, address: 'lid:900000000555', type, media: { bytes, mime, name: 'a.pdf' } });
        return send.mock.lastCall!;
      };
      const [jid, voice] = await sent(MessageContentType.AUDIO, 'audio/ogg');
      expect(jid).toBe(CUSTOMER);
      expect(voice).toMatchObject({ audio: bytes, ptt: true, mimetype: 'audio/ogg; codecs=opus' });
      expect((voice as { waveform: Uint8Array }).waveform).toHaveLength(64);
      expect((await sent(MessageContentType.IMAGE, 'image/png'))[1]).toMatchObject({ image: bytes, caption: 'hi' });
      expect((await sent(MessageContentType.DOCUMENT, 'application/pdf'))[1]).toMatchObject({ document: bytes, fileName: 'a.pdf' });
    });
  });

  it('reads existing labels, and says when it could not', async () => {
    const labels = () => events.filter(({ type }) => type.startsWith('label') || type === 'same_person');
    let works = false;
    const { lidMapping } = wire.socket.signalRepository;
    lidMapping.getLIDForPN = async (jid: string) => (jid.startsWith('111111') ? '555@lid' : null);
    await keys.set({ 'app-state-sync-version': { regular: { version: 9 } as never } });
    wire.socket.resyncAppState = async (names) => {
      expect(names).toEqual(['regular']);
      expect(await keys.get('app-state-sync-version', ['regular'])).toEqual({});
      if (!works) return;
      const { ev } = wire.socket;
      ev.emit('labels.edit', { id: '1', name: 'VIP', color: 2, deleted: false, type: 5 });
      ev.emit('labels.edit', { id: '2', name: 'Unread', color: 0, deleted: false, type: 1 });
      const chat = (type: 'add' | 'remove', chatId: string) =>
        ev.emit('labels.association', { type, association: { type: library.LabelAssociationType.Chat, chatId, labelId: '1' } });
      chat('add', '1111111111@s.whatsapp.net');
      chat('remove', '2222222222@s.whatsapp.net');
      chat('add', '12036304@g.us');
      ev.emit('labels.association', {
        type: 'add', association: { type: library.LabelAssociationType.Message, chatId: '1111111111@s.whatsapp.net', messageId: 'm', labelId: '1' },
      });
      await keys.set({ 'app-state-sync-version': { regular: { version: 10 } as never } });
    };
    await expect(session.readLabels()).rejects.toThrow('incomplete');
    works = true;
    await session.readLabels();
    expect(labels()).toEqual([
      { type: 'label', label: { id: '1', name: 'VIP', color: 2, hidden: false, deleted: false } },
      { type: 'label', label: { id: '2', name: 'Unread', color: 0, hidden: true, deleted: false } },
      { type: 'label_chat', labelId: '1', addresses: ['+1111111111', 'lid:555'], labeled: true },
      { type: 'label_chat', labelId: '1', addresses: ['+2222222222'], labeled: false },
    ]);
    wire.socket.ev.emit('lid-mapping.update', { lid: '777@lid', pn: '3333333333@s.whatsapp.net' });
    await vi.waitFor(() => expect(labels().at(-1)).toEqual({ type: 'same_person', addresses: ['+3333333333', 'lid:777'] }));

    wire.socket.resyncAppState = () => new Promise(() => undefined);
    const reading = expect(session.readLabels()).rejects.toThrow('interrupted');
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await session.close();
    await reading;
  });

  it('reports deliveries, readings and the end of the connection', async () => {
    wire.socket.ev.emit('messages.update', [
      { key: { id: 'A', fromMe: true }, update: { status: 3 } },
      { key: { id: 'B', fromMe: true }, update: { status: 4 } },
      { key: { id: 'C', fromMe: false }, update: { status: 4 } },
    ]);
    wire.socket.ev.flush();
    await vi.waitFor(() => expect(events).toEqual([
      { type: 'status', messageId: 'A', status: 'delivered' }, { type: 'status', messageId: 'B', status: 'read' },
    ]));
    connections[0].destroy();
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'closed', reason: 'lost' }));
  });
});

it('draws a waveform from the sizes of the sound packets', () => {
  const page = (...sizes: number[]) => {
    const header = Buffer.alloc(27);
    header.write('OggS');
    header[26] = sizes.length;
    return Buffer.concat([header, Buffer.from(sizes), Buffer.alloc(sizes.reduce((a, b) => a + b, 0))]);
  };
  expect([...waveformOf(Buffer.concat([page(10, 20), page(5, 20)]), 4)]).toEqual([53, 100, 29, 100]);
  expect([...waveformOf(Buffer.from('no sound'), 2)]).toEqual([5, 5]);
});
