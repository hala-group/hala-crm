import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { openTestDatabase, TestDatabase } from '../../test/support/database';
import { FakeProvider, receivedText, testEngine } from '../../test/support/engine';
import { fileStore } from '../common/storage';
import { mediaPath } from '../common/utils/media.util';
import { runAsSystem } from '../database';
import { Conversation } from '../modules/inbox/entities/conversation.entity';
import { MediaState, Message, MessageContentType, MessageDirection, MessageStatus } from '../modules/inbox/entities/message.entity';
import { WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection } from '../modules/whatsapp/entities/whatsapp-account.entity';
import {
  WhatsappAuthKey, WhatsappEvent, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
} from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { LeaseLostError } from './lease.service';
import { type MediaSource, PermanentSendError, type ProviderEvent, UnreadableSessionError } from './providers/whatsapp-provider';

const { LINKING, CONNECTED, UNLINKING } = WhatsAppConnection;

/** With all suites running at once, the database can take longer than the usual second. */
const eventually = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000 });

describe('WhatsApp engine', () => {
  let db: TestDatabase;
  let engine: ReturnType<typeof testEngine>;
  let tenant_id: string;
  let domain_id: string;

  beforeAll(async () => {
    process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    engine = testEngine(db.database);
    tenant_id = (await db.tenant()).id;
    domain_id = (await db.mainDomain(tenant_id)).id;
  });
  afterEach(async () => {
    await engine.sessions.stop();
    // Every engine serves the numbers of all companies.
    await runAsSystem(async () => await db.repository(WhatsappAccount).model.deleteMany({}));
  });
  afterAll(() => db?.close());

  const add = (values: Partial<WhatsappAccount> = {}) =>
    db.save(WhatsappAccount, { tenant_id, domain_id, name: 'N', connection: LINKING, ...values });
  const read = (id: string) => db.repository(WhatsappAccount).findOne({ where: { id, tenant_id } });
  const change = (id: string, values: Partial<WhatsappAccount>) => db.repository(WhatsappAccount).update({ id, tenant_id }, values);
  const messages = () => db.repository(Message).find({ where: { tenant_id }, order: { created_at: 'ASC' } });
  const eventTypes = async () => (await db.repository(WhatsappEvent).find({ where: { tenant_id } })).map(({ type }) => type);
  const connect = async (values: Partial<WhatsappAccount> = {}, phoneNumber = '+15550001') => {
    const account = await add(values);
    await engine.sessions.tick();
    await engine.provider.emit(account, { type: 'connected', phoneNumber });
    return account;
  };
  const queue = async (account: WhatsappAccount, content: string, values: Partial<Message> = {}) => {
    const conversation = await engine.opener.open(account, '+13135550101');
    return db.save(Message, {
      tenant_id, whatsapp_account_id: account.id, conversation_id: conversation.id, direction: MessageDirection.OUTBOUND,
      status: MessageStatus.PENDING, content, whatsapp_message_id: `ID-${content}`, ...values,
    });
  };

  describe('labels', () => {
    const label = { id: '7', name: 'VIP', color: 3, hidden: false, deleted: false };
    const chat = (addresses: string[], labeled = true) => ({ type: 'label_chat' as const, labelId: '7', addresses, labeled });
    const labels = () => db.repository(WhatsappLabel).find({ where: { tenant_id } });
    const addresses = async () =>
      (await db.repository(WhatsappLabelChat).find({ where: { tenant_id } })).map(({ address }) => address).sort();

    it('follows the phone, whichever way a person is named', async () => {
      const account = await connect();
      const emit = (event: ProviderEvent) => engine.provider.emit(account, event);
      await emit({ type: 'label', label });
      await emit(chat(['lid:5']));
      await emit(chat(['lid:5']));
      expect(await addresses()).toEqual(['lid:5']);
      await emit({ type: 'same_person', addresses: ['+13135550101', 'lid:5'] });
      await emit({ type: 'same_person', addresses: ['+13135550102', 'lid:6'] });
      expect(await addresses()).toEqual(['+13135550101', 'lid:5']);
      await emit(chat(['+13135550101', 'lid:5'], false));
      expect(await addresses()).toEqual([]);

      await emit(chat(['+13135550101']));
      await emit({ type: 'label', label: { id: '7', hidden: false, deleted: true } });
      expect(await addresses()).toEqual([]);
      expect(await labels()).toMatchObject([{ name: 'VIP', color: 3, deleted: true }]);

      await engine.labels.publishChanges();
      await engine.labels.publishChanges();
      expect((await eventTypes()).filter((type) => type === 'labels')).toHaveLength(1);
    });

    it('reads the existing ones once, and again after a failure or a new link', async () => {
      let reads = 0;
      engine.provider.onReadLabels = async (account) => {
        reads += 1;
        if (reads === 1) throw new Error('interrupted');
        await engine.provider.emit(account, { type: 'label', label });
      };
      const account = await connect();
      await engine.sessions.readLabels();
      expect((await read(account.id))!.labels_imported_at).toBeNull();
      await engine.sessions.readLabels(); // too early to try again
      expect(reads).toBe(1);
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 20 * 60_000 });
      try {
        await engine.sessions.renewLeases();
        await engine.sessions.readLabels();
      } finally {
        vi.useRealTimers();
      }
      expect(reads).toBe(2);
      expect((await read(account.id))!.labels_imported_at).toBeInstanceOf(Date);
      await engine.provider.emit(account, { type: 'connected', phoneNumber: '+15550001' });
      await engine.sessions.readLabels();
      expect(reads).toBe(2);

      await change(account.id, { connection: UNLINKING });
      await engine.sessions.tick();
      expect(await read(account.id)).toMatchObject({ connection: 'unlinked', labels_imported_at: null });
      expect(await labels()).toEqual([]);
    });
  });

  describe('sessions', () => {
    it('shows the code, then learns the number of the phone', async () => {
      const account = await add();
      await engine.sessions.tick();
      await engine.provider.emit(account, { type: 'qr', qr: 'CODE' });
      expect(await read(account.id)).toMatchObject({ connection: 'linking', qr: 'CODE' });
      await engine.provider.emit(account, { type: 'connected', phoneNumber: '+15550001' });
      expect(await read(account.id)).toMatchObject({ connection: 'connected', qr: null, phone_number: '+15550001' });
      expect(await eventTypes()).toEqual(['account', 'account']);
    });

    it('gives up when nobody scans the code', async () => {
      const account = await add();
      await engine.sessions.tick();
      await engine.provider.emit(account, { type: 'closed', reason: 'qr_expired' });
      await eventually(async () => expect(await read(account.id)).toMatchObject({ connection: 'unlinked', connection_error: 'qr_expired' }));
      await engine.sessions.tick();
      expect(engine.provider.calls).toEqual(['open', 'close', 'forget']);
    });

    it('connects again at once after a restart of the engine, and after WhatsApp asks for it', async () => {
      const account = await connect();
      await engine.sessions.stop();
      expect(await read(account.id)).toMatchObject({ connection: 'connected' });
      const next = testEngine(db.database);
      await next.sessions.tick();
      expect(next.provider.calls).toEqual(['open']);
      expect(await read(account.id)).toMatchObject({ connection: 'reconnecting' });
      await next.provider.emit(account, { type: 'connected', phoneNumber: '+15550001' });
      expect(await read(account.id)).toMatchObject({ connection: 'connected' });
      await next.provider.emit(account, { type: 'closed', reason: 'restart' });
      await eventually(() => expect(next.provider.calls).toEqual(['open', 'close', 'open']));
      await next.sessions.stop();
    });

    it('waits before it tries a lost connection again', async () => {
      const account = await connect();
      await engine.provider.emit(account, { type: 'closed', reason: 'lost' });
      await eventually(async () => expect(await read(account.id)).toMatchObject({ connection: 'reconnecting' }));
      await engine.sessions.tick();
      expect(engine.provider.calls).toEqual(['open', 'close']);
      await eventually(async () => {
        await engine.sessions.tick();
        expect(engine.provider.calls).toEqual(['open', 'close', 'open']);
      });
    });

    it('runs each number in one engine only, and moves it when that engine dies', async () => {
      const account = await connect();
      const second = testEngine(db.database);
      await second.sessions.tick();
      expect(second.provider.calls).toEqual([]);
      await runAsSystem(async () => await db.repository(WhatsappLease).model.updateOne(
        { whatsapp_account_id: account.id }, { $set: { expires_at: new Date(0) } }));
      await second.sessions.tick();
      expect(second.provider.calls).toEqual(['open']);
      await engine.sessions.renewLeases();
      expect(engine.provider.calls).toEqual(['open', 'close']);
      await engine.provider.emit(account, { type: 'message', message: receivedText('late') });
      expect(await messages()).toEqual([]);
      await second.sessions.stop();
    });

    it('unlinks on request, also when the number is not running', async () => {
      const account = await connect();
      await change(account.id, { connection: UNLINKING });
      await engine.sessions.tick();
      expect(engine.provider.calls).toEqual(['open', 'logout', 'close', 'forget']);
      expect(await read(account.id)).toMatchObject({ connection: 'unlinked', connection_error: null, phone_number: '+15550001' });
      const idle = await add({ connection: UNLINKING, status: WhatsAppAccountStatus.INACTIVE });
      await engine.sessions.tick();
      expect(await read(idle.id)).toMatchObject({ connection: 'unlinked' });
    });

    it('stops a deactivated number without unlinking its phone', async () => {
      const account = await connect();
      await change(account.id, { status: WhatsAppAccountStatus.INACTIVE });
      await engine.sessions.tick();
      expect(engine.provider.calls).toEqual(['open', 'close']);
      expect(await read(account.id)).toMatchObject({ connection: 'connected' });
    });

    it('refuses another phone for a number with conversations, and one phone twice', async () => {
      const account = await add({ phone_number: '+15550009' });
      await engine.opener.open(account, '+13135550101');
      await engine.sessions.tick();
      await engine.provider.emit(account, { type: 'connected', phoneNumber: '+15550001' });
      await eventually(async () => expect(await read(account.id)).toMatchObject({
        connection: 'unlinked', connection_error: 'other_number', phone_number: '+15550009',
      }));
      expect(engine.provider.calls).toEqual(['open', 'logout', 'close', 'forget']);

      await connect({}, '+15550001');
      const twice = await connect({}, '+15550001');
      await eventually(async () => expect(await read(twice.id)).toMatchObject({
        connection: 'unlinked', connection_error: 'number_in_use', phone_number: null,
      }));
      const elsewhere = await db.tenant();
      const theirs = await db.save(WhatsappAccount, {
        tenant_id: elsewhere.id, domain_id: (await db.mainDomain(elsewhere.id)).id, name: 'T', connection: LINKING,
      });
      await engine.sessions.tick();
      await engine.provider.emit(theirs, { type: 'connected', phoneNumber: '+15550002' });
      expect(await db.repository(WhatsappAccount).findOne({ where: { id: theirs.id, tenant_id: elsewhere.id } }))
        .toMatchObject({ connection: 'connected' });
    });

    it('says when the saved session cannot be read', async () => {
      const account = await add({ connection: CONNECTED });
      engine.provider.onOpen = async () => { throw new UnreadableSessionError('x'); };
      await engine.sessions.tick();
      expect(await read(account.id)).toMatchObject({ connection: 'reconnecting', connection_error: 'session_unreadable' });
    });
  });

  describe('receiving', () => {
    it('stores every message of a customer once, in one conversation', async () => {
      const account = await connect();
      const texts = ['a', 'b', 'c'].map((id) => receivedText(id));
      for (const message of [...texts, ...texts]) await engine.provider.emit(account, { type: 'message', message });
      await Promise.all([1, 2, 3].map(() => engine.inbound.receive({ id: account.id, tenantId: tenant_id }, receivedText('d'))));
      expect((await messages()).map(({ content }) => content)).toEqual(['a', 'b', 'c', 'd']);
      const conversations = await db.repository(Conversation).find({ where: { tenant_id } });
      expect(conversations).toEqual([expect.objectContaining({ unread_count: 4, phone_number: '+13135550101' })]);
      expect((await eventTypes()).filter((type) => type === 'message')).toHaveLength(4);
    });

    it('keeps the messages of two companies apart, even with the same IDs', async () => {
      const account = await connect();
      const other = await db.tenant();
      const theirs = await db.save(WhatsappAccount, { tenant_id: other.id, domain_id: (await db.mainDomain(other.id)).id, name: 'T' });
      await engine.inbound.receive({ id: account.id, tenantId: tenant_id }, receivedText('same'));
      await engine.inbound.receive({ id: theirs.id, tenantId: other.id }, receivedText('same'));
      expect(await messages()).toHaveLength(1);
      expect(await db.repository(Message).count({ where: { tenant_id: other.id } })).toBe(1);
    });

    it('stores what was written on the phone as sent, and dates old messages by WhatsApp', async () => {
      const account = await connect();
      const sentAt = new Date(Date.now() - 3_600_000);
      await engine.provider.emit(account, { type: 'message', message: receivedText('in', { sentAt }) });
      await engine.provider.emit(account, { type: 'message', message: receivedText('out', { outgoing: true, name: undefined }) });
      const [first, second] = await messages();
      expect(first.created_at).toEqual(sentAt);
      expect(second).toMatchObject({ direction: 'outbound', status: 'sent' });
      expect(await db.repository(Conversation).findOne({ where: { tenant_id } })).toMatchObject({ unread_count: 0 });
    });

    it('stores a message after the database was away for a moment', async () => {
      const account = await connect();
      engine.sessions.storeRetriesMs = [10, 10];
      const receive = vi.spyOn(engine.inbound, 'receive').mockRejectedValueOnce(new Error('away'));
      const owned = vi.spyOn(engine.leases, 'assertOwned').mockRejectedValueOnce(new Error('away'));
      await engine.provider.emit(account, { type: 'message', message: receivedText('kept') });
      expect([receive.mock.calls.length, owned.mock.calls.length]).toEqual([2, 3]);
      expect(await messages()).toHaveLength(1);
    });

    const media: MediaSource = { kind: 'image', mime: 'image/jpeg', key: 'k', message: { jid: 'j', id: 'i', fromMe: false } };
    const photo = (id: string, size?: number) =>
      receivedText(id, { type: MessageContentType.IMAGE, text: 'caption', media: { ...media, size } });

    it('stores the message first and fetches its file afterwards', async () => {
      const account = await connect();
      await engine.provider.emit(account, { type: 'message', message: photo('p') });
      expect((await messages())[0]).toMatchObject({ media_state: 'pending', content: 'caption' });
      await engine.sessions.work();
      const [message] = await messages();
      expect(message).toMatchObject({ media_state: 'ready', media_source: null, media_mime: 'image/jpeg' });
      expect((await fileStore().read(mediaPath(message.media_file!)))!.toString()).toBe('file');
      expect(await eventTypes()).toContain('message_updated');
    });

    it('tries a failed file again later and finally gives up', async () => {
      const account = await connect();
      await engine.provider.emit(account, { type: 'message', message: photo('p') });
      await engine.provider.emit(account, { type: 'message', message: photo('huge', 1e9) });
      const download = vi.fn().mockRejectedValue(new Error('gone'));
      engine.provider.onDownload = download;
      await engine.sessions.work();
      await engine.sessions.work();
      expect(download).toHaveBeenCalledTimes(1); // the second try is not due, and the huge file is not wanted
      for (let i = 0; i < 9; i++) {
        await db.repository(Message).update({ tenant_id, media_state: MediaState.PENDING }, { retry_at: null });
        await engine.sessions.work();
      }
      expect(download).toHaveBeenCalledTimes(8);
      expect((await messages()).map(({ media_state }) => media_state)).toEqual(['failed', 'failed']);
    });
  });

  describe('sending', () => {
    it('sends waiting messages in order and only while connected', async () => {
      const account = await add();
      for (const content of ['1', '2', '3']) await queue(account, content);
      await engine.sessions.tick();
      await engine.sessions.work();
      expect(engine.provider.sent).toEqual([]);
      await engine.provider.emit(account, { type: 'connected', phoneNumber: '+15550001' });
      await Promise.all([engine.sessions.work(), engine.sessions.work()]);
      expect(engine.provider.sent.map(({ id, address, text }) => [id, address, text])).toEqual(
        ['1', '2', '3'].map((text) => [`ID-${text}`, '+13135550101', text]),
      );
      expect((await messages()).map(({ status }) => status)).toEqual(['sent', 'sent', 'sent']);
      expect(await engine.outbound.payloadOf({ id: account.id, tenantId: tenant_id }, 'ID-1')).toBe('{"sent":"ID-1"}');
    });

    it('sends again under the same ID after a crash or an error', async () => {
      const account = await connect();
      const { id } = await queue(account, 'x');
      const tried: string[] = [];
      engine.provider.onSend = async (message) => {
        tried.push(message.id);
        if (tried.length === 1) throw new Error('no answer');
      };
      await engine.sessions.work();
      expect((await messages())[0]).toMatchObject({ status: 'pending', attempts: 1, retry_at: expect.any(Date) });
      await engine.sessions.work();
      expect(tried).toHaveLength(1);
      await db.repository(Message).update({ id, tenant_id }, { retry_at: new Date(0) });
      await engine.sessions.work();
      expect(tried).toEqual(['ID-x', 'ID-x']);
      expect((await messages())[0].status).toBe('sent');
    });

    it('explains messages that can never go out, and goes on with the next', async () => {
      const account = await connect();
      await queue(account, 'bad');
      await queue(account, 'photo', { content_type: MessageContentType.IMAGE, media_file: 'missing.jpg' });
      await queue(account, 'old', { created_at: new Date(Date.now() - 7_200_000) });
      await queue(account, 'good');
      engine.provider.onSend = async ({ text }) => {
        if (text === 'bad') throw new PermanentSendError('not_on_whatsapp');
      };
      await engine.sessions.work();
      await engine.outbound.failStale();
      const result = Object.fromEntries((await messages()).map(({ content, status, error }) => [content, [status, error]]));
      expect(result).toEqual({
        bad: ['failed', expect.stringContaining('ليس على واتساب')],
        photo: ['failed', expect.stringContaining('غير موجود')],
        old: ['failed', expect.stringContaining('ساعة')],
        good: ['sent', null],
      });
      expect(engine.provider.sent.map(({ text }) => text)).toEqual(['good']);
    });

    it('never moves a status back', async () => {
      const account = await connect();
      await queue(account, 'x');
      // The report arrives before sending has ended.
      engine.provider.onSend = () => engine.provider.emit(account, { type: 'status', messageId: 'ID-x', status: MessageStatus.READ });
      await engine.sessions.work();
      expect((await messages())[0].status).toBe('read');
      await engine.provider.emit(account, { type: 'status', messageId: 'ID-x', status: MessageStatus.DELIVERED });
      expect((await messages())[0].status).toBe('read');
    });
  });

  describe('saved sessions', () => {
    const open = async (values: Partial<WhatsappAccount> = {}) => {
      const record = await add(values);
      const account = { id: record.id, tenantId: tenant_id };
      const lease = (await engine.leases.acquire(account))!;
      return { account, lease, ...(await engine.auth.load(account, lease.fencingToken)) };
    };

    it('stores keys encrypted and finds them again, also when they differ only by case', async () => {
      const { account, lease, state, saveCreds } = await open();
      const device = (byte: number) => ({ public: new Uint8Array([byte]), private: new Uint8Array([byte, 1]) });
      await state.keys.set({ 'pre-key': { ab: device(1), AB: device(2), old: device(3) } });
      await state.keys.set({ 'pre-key': { old: null } });
      state.creds.me = { id: '15550001@s.whatsapp.net' };
      await saveCreds();
      const stored = await db.repository(WhatsappAuthKey).find({ where: { tenant_id } });
      expect(stored).toHaveLength(3);
      expect(JSON.stringify(stored)).not.toContain('15550001');

      const again = await engine.auth.load(account, lease.fencingToken);
      expect(again.state.creds.me?.id).toBe('15550001@s.whatsapp.net');
      const keys = await again.state.keys.get('pre-key', ['ab', 'AB', 'old']);
      expect(Object.keys(keys).toSorted()).toEqual(['AB', 'ab']);
      expect([...keys.ab.public]).toEqual([1]);
      expect([...keys.AB.private]).toEqual([2, 1]);
    });

    it('refuses a session under another encryption key instead of starting a new one', async () => {
      const { account, lease, saveCreds } = await open();
      await saveCreds();
      const other = testEngine(db.database, new FakeProvider());
      await expect(other.auth.load(account, lease.fencingToken)).rejects.toThrow(UnreadableSessionError);
      expect(() => testEngine(db.database, undefined, 'short')).toThrow('WHATSAPP_ENCRYPTION_KEY');
    });

    it('lets an engine that lost the number write nothing', async () => {
      const { account, lease, saveCreds } = await open();
      await engine.leases.release(lease);
      const next = testEngine(db.database);
      expect((await next.leases.acquire(account))!.fencingToken).toBe(lease.fencingToken + 1);
      await expect(saveCreds()).rejects.toThrow(LeaseLostError);
      await expect(engine.auth.forget(account, lease.fencingToken)).rejects.toThrow(LeaseLostError);
    });
  });

  it('removes events that everyone has seen', async () => {
    const event = (created_at: Date) => db.save(WhatsappEvent, { tenant_id, type: 'account', record_id: domain_id, created_at });
    await event(new Date(Date.now() - 3_600_000));
    await event(new Date());
    await engine.events.clean();
    expect(await eventTypes()).toHaveLength(1);
  });
});
