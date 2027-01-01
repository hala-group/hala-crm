import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { testEngine } from '../../../test/support/engine';
import { fileStore } from '../../common/storage';
import type { AuditLogService } from '../audit-log/audit-log.service';
import { User } from '../users/entities/user.entity';
import { WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappEngineHeartbeat } from '../whatsapp/entities/whatsapp-engine.entities';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { Conversation } from './entities/conversation.entity';
import { Message, MessageContentType, MessageDirection, MessageStatus } from './entities/message.entity';
import { InboxGateway } from './inbox.gateway';
import { InboxService } from './inbox.service';

describe('InboxService', () => {
  let db: TestDatabase;
  let service: InboxService;
  let tenant_id: string;
  let domain_id: string;
  let account: WhatsappAccount;
  let rep: User;
  const gateway = { emitNewMessage: vi.fn(), emitConversationUpdated: vi.fn() };

  beforeAll(async () => {
    process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
    db = await openTestDatabase();
    const audit = { log: async () => null } as unknown as AuditLogService;
    const whatsapp = new WhatsappService(
      db.repository(WhatsappAccount), db.repository(Conversation), db.repository(WhatsappEngineHeartbeat), db.domains, audit,
    );
    service = new InboxService(
      db.repository(Conversation), db.repository(Message), db.repository(WhatsappAccount), db.repository(User), whatsapp,
      testEngine(db.database).opener, gateway as unknown as InboxGateway,
    );
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    tenant_id = (await db.tenant()).id;
    domain_id = (await db.mainDomain(tenant_id)).id;
    rep = await db.user(tenant_id, { name: 'Mona' });
    account = await db.save(WhatsappAccount, { tenant_id, domain_id, name: 'Main', connection: WhatsAppConnection.CONNECTED });
  });
  afterAll(() => db?.close());

  const conversation = async (values: Partial<Conversation> = {}) =>
    db.save(Conversation, {
      tenant_id, domain_id, whatsapp_account_id: account.id, phone_number: '+13135550101',
      customer_id: (await db.customer(tenant_id, { name: 'Lina' })).id, last_message_at: new Date(1), ...values,
    });
  const upload = (content: string | Buffer, mimetype: string, originalname: string) =>
    ({ buffer: Buffer.from(content as Buffer), mimetype, originalname });

  it('resets the unread count when a conversation is read', async () => {
    const { id } = await conversation({ unread_count: 3 });
    expect(await service.markConversationAsRead(tenant_id, id)).toMatchObject({ success: true, unread_count: 0 });
    expect(await db.repository(Conversation).findOne({ where: { id, tenant_id } })).toMatchObject({
      unread_count: 0, last_read_at: expect.any(Date),
    });
    expect(gateway.emitConversationUpdated).toHaveBeenCalledTimes(1);
  });

  it('shows the last message of each conversation, newest conversation first', async () => {
    const old = await conversation({ phone_number: '+1' });
    const recent = await conversation({ phone_number: '+2', last_message_at: new Date(2) });
    let count = 0;
    const message = (conversation_id: string, content: string, time: number, values: Partial<Message> = {}) =>
      db.save(Message, {
        tenant_id, conversation_id, content, whatsapp_account_id: account.id, whatsapp_message_id: `m${++count}`,
        direction: MessageDirection.INBOUND, status: MessageStatus.DELIVERED, created_at: new Date(time), ...values,
      });
    await message(old.id, 'last', 5);
    await message(old.id, 'first', 3);
    await message(recent.id, '', 4, {
      content_type: MessageContentType.IMAGE, media_file: 'secret.jpg', media_source: { key: 'secret' }, sent_payload: 'secret',
    });

    const list = await service.findAllConversations(tenant_id);
    expect(list.map((item) => [item.phone_number, item.last_message])).toEqual([['+2', 'صورة'], ['+1', 'last']]);
    expect(list[0]).toMatchObject({ customer: { name: 'Lina' }, lead: null, unread_count: 0 });
    expect((await service.findConversationMessages(tenant_id, old.id)).map(({ content }) => content)).toEqual(['first', 'last']);
    expect(JSON.stringify(await service.findConversationMessages(tenant_id, recent.id))).not.toContain('secret');
  });

  it('counts the wait of a customer from the first message without a reply', async () => {
    let count = 0;
    const talk = async (...messages: [MessageDirection, number, MessageStatus?][]) => {
      const { id } = await conversation({ phone_number: `+${++count}` });
      for (const [direction, time, status = MessageStatus.DELIVERED] of messages)
        await db.save(Message, {
          tenant_id, conversation_id: id, whatsapp_account_id: account.id, whatsapp_message_id: `w${++count}`, content: 'x',
          direction, status, created_at: new Date(time),
        });
      return id;
    };
    const { INBOUND, OUTBOUND } = MessageDirection;
    const expected = new Map([
      [await talk(), null],
      [await talk([INBOUND, 10], [INBOUND, 20]), 10],
      [await talk([INBOUND, 10], [OUTBOUND, 20], [INBOUND, 30], [INBOUND, 40]), 30],
      [await talk([INBOUND, 10], [OUTBOUND, 20, MessageStatus.PENDING]), null],
      [await talk([INBOUND, 10], [OUTBOUND, 20, MessageStatus.FAILED]), 10],
      [await talk([OUTBOUND, 10], [INBOUND, 10]), 10],
      [await talk([INBOUND, 10], [OUTBOUND, 10]), null],
    ]);
    const list = await service.findAllConversations(tenant_id);
    expect(new Map(list.map(({ id, waiting_since }) => [id, waiting_since?.getTime() ?? null]))).toEqual(expected);

    // Reading is not replying.
    const [waiting, answered] = [...expected.keys()].slice(1, 3);
    await service.markConversationAsRead(tenant_id, waiting);
    await service.sendMessage(tenant_id, answered, { content: 'hi' }, rep.id);
    const after = new Map((await service.findAllConversations(tenant_id)).map(({ id, waiting_since }) => [id, waiting_since]));
    expect([after.get(waiting)?.getTime(), after.get(answered)]).toEqual([10, null]);
  });

  it('queues a message once, however often the same request arrives', async () => {
    const { id } = await conversation({ unread_count: 2 });
    const dto = { content: 'hi', client_message_id: 'c1' };
    const answers = await Promise.all([1, 2, 3].map(() => service.sendMessage(tenant_id, id, dto, rep.id)));
    expect(new Set(answers.map((answer) => answer.id)).size).toBe(1);
    expect(answers[0]).toMatchObject({ status: 'pending', content: 'hi', whatsapp_message_id: expect.stringMatching(/^3EB0[0-9A-F]{18}$/) });
    expect(gateway.emitNewMessage).toHaveBeenCalledTimes(1);
    await service.sendMessage(tenant_id, id, { content: 'hi' }, rep.id);
    await service.sendMessage(tenant_id, id, { content: 'hi' }, rep.id);
    expect(await service.findConversationMessages(tenant_id, id)).toHaveLength(3);
    expect(await db.repository(Conversation).findOne({ where: { id, tenant_id } })).toMatchObject({ unread_count: 0 });
  });

  it('names the employee behind each reply, also after the employee is renamed or deleted', async () => {
    const { id, phone_number } = await conversation();
    const other = await db.user(tenant_id, { name: 'Omar' });
    expect(await service.sendMessage(tenant_id, id, { content: 'one' }, rep.id)).toMatchObject({ sent_by: rep.id, sent_by_name: 'Mona' });
    await service.sendFile(tenant_id, id, upload('text', 'text/plain', 'a.txt'), {}, other.id);
    await service.startConversation(tenant_id, { phone_number, content: 'three' }, other.id);
    // Written on the phone.
    await db.save(Message, {
      tenant_id, conversation_id: id, whatsapp_account_id: account.id, whatsapp_message_id: 'phone', content: 'four',
      direction: MessageDirection.OUTBOUND, status: MessageStatus.SENT,
    });
    expect(gateway.emitNewMessage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sent_by_name: 'Omar' }));

    await db.repository(User).update({ id: other.id, tenant_id }, { name: 'Changed' });
    await db.repository(User).delete({ id: rep.id, tenant_id });
    const messages = await service.findConversationMessages(tenant_id, id);
    expect(messages.map(({ sent_by, sent_by_name }) => [sent_by, sent_by_name])).toEqual([
      [null, 'Mona'], [other.id, 'Omar'], [other.id, 'Omar'], [null, null],
    ]);
  });

  it('refuses to send from a number that is stopped or not linked', async () => {
    const { id } = await conversation();
    for (const values of [{ status: WhatsAppAccountStatus.INACTIVE }, { connection: WhatsAppConnection.UNLINKED }]) {
      await db.repository(WhatsappAccount).update(
        { id: account.id, tenant_id }, { status: WhatsAppAccountStatus.ACTIVE, connection: WhatsAppConnection.CONNECTED, ...values },
      );
      await expect(service.sendMessage(tenant_id, id, { content: 'x' }, rep.id)).rejects.toThrow('غير مرتبط');
    }
    expect(await service.findConversationMessages(tenant_id, id)).toEqual([]);
  });

  it('recognises files by their content and serves nothing that runs in the browser', async () => {
    const { id } = await conversation();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);
    const image = await service.sendFile(tenant_id, id, upload(png, 'text/html', 'a.html'), { caption: ' look ' }, rep.id);
    expect(image).toMatchObject({ content_type: 'image', media_mime: 'image/png', content: 'look', media_state: 'ready' });
    const page = await service.sendFile(tenant_id, id, upload('<script>', 'text/html', '../../عقد.html'), {}, rep.id);
    expect(page).toMatchObject({ content_type: 'document', media_mime: 'text/html' });
    const served = await service.findMedia(tenant_id, page.id);
    expect(served.mime).toBe('application/octet-stream');
    expect(served.file).toMatch(/^media\/[0-9a-f-]{36}\.html$/);
    expect(await fileStore().read((await service.findMedia(tenant_id, image.id)).file)).toEqual(png);
    const other = await db.tenant();
    await expect(service.findMedia(other.id, image.id)).rejects.toThrow('غير موجود');
  });

  it('turns a recording into a voice note', async () => {
    const { id } = await conversation();
    const samples = 8000;
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(8000 * Math.sin(i / 3)), 44 + i * 2);
    const voice = await service.sendFile(tenant_id, id, upload(wav, 'audio/wav', 'voice.wav'), { caption: 'dropped' }, rep.id);
    expect(voice).toMatchObject({ content_type: 'audio', media_mime: 'audio/ogg', content: '' });
    const { file } = await service.findMedia(tenant_id, voice.id);
    expect((await fileStore().read(file))!.subarray(0, 4).toString()).toBe('OggS');
  });
});
