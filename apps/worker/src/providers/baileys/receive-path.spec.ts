import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { type AddressInfo, type Socket } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DEFAULT_CONNECTION_CONFIG, encodeWAMessage, generateSignalPubKey, getNextPreKeys, initAuthCreds, proto,
  type AuthenticationCreds, type BinaryNode, type SignalDataSet, type SignalDataTypeMap, type SignalKeyStore,
  type UserFacingSocketConfig, type WASocket } from '@whiskeysockets/baileys';
import { type NormalizedInboundMessage, type ProviderEvent, type ProviderSession } from '@hala/shared';
import { type EncryptedAuthStateStore } from './auth-state.store.js';
import { BaileysProvider } from './baileys.provider.js';

// Runs real Signal encryption through the real Baileys receive path. Only the WhatsApp server is replaced.
const wire = vi.hoisted(() => ({ url: '', socket: undefined as unknown, receipts: [] as Record<string, string>[] }));
vi.mock('@whiskeysockets/baileys', async importOriginal => {
  const actual = await importOriginal<typeof import('@whiskeysockets/baileys')>();
  return { ...actual,
    fetchLatestWaWebVersion: vi.fn().mockResolvedValue({ version: [2, 3000, 1059582802], isLatest: true }),
    default: (config: UserFacingSocketConfig) => {
      const base = config.logger!;
      const logger: typeof base = { ...base, child: () => logger, debug: (details: unknown, text?: string) => {
        if (text === 'sending receipt for messages') wire.receipts.push((details as { attrs: Record<string, string> }).attrs);
      } };
      const socket = actual.default({ ...config, logger, waWebSocketUrl: wire.url });
      wire.socket = socket;
      return socket;
    } };
});

const OWN_DEVICE = '900000000001:52@lid';
const PHONE = '900000000001@lid';
const CUSTOMER = '900000000555@lid';
const GROUP = '120363000000000001@g.us';
const MEMBER = '900000000777@lid';
const quiet = { level: 'silent', child: () => quiet, trace() {}, debug() {}, info() {}, warn() {}, error() {} };

function memoryKeys(): SignalKeyStore {
  const values = new Map<string, unknown>();
  return {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => Object.fromEntries(ids.flatMap(id => {
      const value = values.get(`${type}:${id}`);
      return value === undefined ? [] : [[id, value as SignalDataTypeMap[T]]];
    })),
    set: async (data: SignalDataSet) => {
      for (const [type, entries] of Object.entries(data)) for (const [id, value] of Object.entries(entries ?? {})) {
        if (value === null || value === undefined) values.delete(`${type}:${id}`);
        else values.set(`${type}:${id}`, value);
      }
    }
  };
}

function remoteDevice() {
  const keys = memoryKeys();
  return DEFAULT_CONNECTION_CONFIG.makeSignalRepository({ creds: initAuthCreds(), keys: { ...keys,
    isInTransaction: () => false, transaction: work => work(), transactWith: (_options, work) => work() } }, quiet);
}

describe('WhatsApp receive path', () => {
  const account = { id: new Types.ObjectId().toString(), tenantId: new Types.ObjectId().toString() };
  let server: Server;
  let connections: Socket[];
  let creds: AuthenticationCreds;
  let keys: SignalKeyStore;
  let session: ProviderSession;
  let received: NormalizedInboundMessage[];

  beforeEach(async () => {
    connections = [];
    received = [];
    wire.receipts = [];
    server = createServer();
    server.on('upgrade', (request, socket: Socket) => {
      connections.push(socket);
      socket.on('error', () => {});
      const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.resume();
    });
    await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
    wire.url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    creds = initAuthCreds();
    creds.me = { id: '201000000001:52@s.whatsapp.net', lid: OWN_DEVICE, name: 'Hala' };
    creds.account = { details: Buffer.alloc(4), accountSignatureKey: Buffer.alloc(32), accountSignature: Buffer.alloc(64),
      deviceSignature: Buffer.alloc(64) };
    creds.registered = true;
    keys = memoryKeys();
    const auth = { load: async () => ({ state: { creds, keys }, saveCreds: async () => {} }) };
    session = await new BaileysProvider(auth as unknown as EncryptedAuthStateStore).open(account, 1, async (event: ProviderEvent) => {
      if (event.type === 'wa.message.in') received.push(event.message);
    });
    await vi.waitFor(() => expect((wire.socket as WASocket).ws.isOpen).toBe(true));
  });

  afterEach(async () => {
    await session.close();
    for (const connection of connections) connection.destroy();
    await new Promise(resolve => { server.close(resolve); });
  });

  async function connect(device: ReturnType<typeof remoteDevice>): Promise<void> {
    const { update, preKeys } = await getNextPreKeys({ creds, keys }, 1);
    Object.assign(creds, update);
    const [[id, preKey]] = Object.entries(preKeys) as [[string, (typeof preKeys)[number]]];
    await device.injectE2ESession({ jid: OWN_DEVICE, session: {
      registrationId: creds.registrationId, identityKey: generateSignalPubKey(creds.signedIdentityKey.public),
      signedPreKey: { keyId: creds.signedPreKey.keyId, publicKey: generateSignalPubKey(creds.signedPreKey.keyPair.public),
        signature: creds.signedPreKey.signature },
      preKey: { keyId: Number(id), publicKey: generateSignalPubKey(preKey.public) }
    } });
  }

  const deliver = (attrs: Record<string, string>, content: BinaryNode[]): void => {
    (wire.socket as WASocket).ws.emit('CB:message', { tag: 'message',
      attrs: { type: 'text', t: String(Math.floor(Date.now() / 1000)), offline: '0', ...attrs }, content });
  };
  const enc = (type: string, content: Uint8Array): BinaryNode => ({ tag: 'enc', attrs: { v: '2', type }, content: Buffer.from(content) });

  async function phoneMessage(device: ReturnType<typeof remoteDevice>, text: string): Promise<BinaryNode> {
    const { type, ciphertext } = await device.encryptMessage({ jid: OWN_DEVICE, data: encodeWAMessage(proto.Message.create({
      deviceSentMessage: { destinationJid: CUSTOMER, message: { conversation: text } } })) });
    return enc(type, ciphertext);
  }

  it('publishes phone messages while the offline backlog is still open and confirms them to the phone', async () => {
    const phone = remoteDevice();
    await connect(phone);
    deliver({ id: 'FROM-PHONE', from: PHONE, recipient: CUSTOMER }, [await phoneMessage(phone, 'hello')]);
    // No end-of-backlog notice is ever sent here.
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 8_000 });
    expect(received[0]).toMatchObject({ waMessageId: 'FROM-PHONE', direction: 'out', text: 'hello', waId: CUSTOMER });
    expect(wire.receipts).toContainEqual({ id: 'FROM-PHONE', type: 'sender', to: PHONE, recipient: CUSTOMER });
  }, 15_000);

  it('reads a group message whose sender key arrives with it', async () => {
    const member = remoteDevice();
    const group = await member.encryptGroupMessage({ group: GROUP, meId: MEMBER,
      data: encodeWAMessage(proto.Message.create({ conversation: 'group hello' })) });
    await connect(member);
    // A known number: the replaced server cannot answer the lookup for a new one.
    await keys.set({ 'lid-mapping': { '201000000777': '900000000777', '900000000777_reverse': '201000000777' } });
    const key = await member.encryptMessage({ jid: OWN_DEVICE, data: encodeWAMessage(proto.Message.create({
      senderKeyDistributionMessage: { groupId: GROUP, axolotlSenderKeyDistributionMessage: group.senderKeyDistributionMessage } })) });
    deliver({ id: 'FROM-GROUP', from: GROUP, participant: MEMBER, participant_pn: '201000000777@s.whatsapp.net', addressing_mode: 'lid' },
      [enc(key.type, key.ciphertext), enc('skmsg', group.ciphertext)]);
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 8_000 });
    expect(received[0]).toMatchObject({ waMessageId: 'FROM-GROUP', direction: 'in', text: 'group hello',
      sender: { waId: '201000000777@s.whatsapp.net' } });
  }, 15_000);

  it('hands over confirmed messages when the session is drained for shutdown', async () => {
    const phone = remoteDevice();
    await connect(phone);
    deliver({ id: 'BEFORE-STOP', from: PHONE, recipient: CUSTOMER }, [await phoneMessage(phone, 'last one')]);
    await vi.waitFor(() => expect(wire.receipts).toHaveLength(1));
    await session.drain?.();
    expect(received.map(message => message.waMessageId)).toEqual(['BEFORE-STOP']);
  });

  it('keeps reading after a message that cannot be decrypted', async () => {
    const phone = remoteDevice();
    await connect(phone);
    const broken = await phoneMessage(phone, 'broken');
    (broken.content as Buffer).writeUInt8((broken.content as Buffer).at(-3)! ^ 0xff, (broken.content as Buffer).length - 3);
    deliver({ id: 'BROKEN', from: PHONE, recipient: CUSTOMER }, [broken]);
    deliver({ id: 'READABLE', from: PHONE, recipient: CUSTOMER }, [await phoneMessage(phone, 'readable')]);
    await vi.waitFor(() => expect(received).toHaveLength(1), { timeout: 8_000 });
    expect(received[0]).toMatchObject({ waMessageId: 'READABLE', text: 'readable' });
  }, 15_000);
});
