import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { UserFile } from '../files/entities/user-file.entity';
import { User } from '../users/entities/user.entity';
import { TeamConversation } from './entities/team-conversation.entity';
import { TeamMessage, TeamMessageType } from './entities/team-message.entity';
import { TeamChatGateway } from './team-chat.gateway';
import { TeamChatService } from './team-chat.service';

describe('TeamChatService', () => {
  let db: TestDatabase;
  let service: TeamChatService;
  let tenantId: string;
  let users: User[];
  const gateway = {
    isUserOnline: () => true,
    emitNewTeamMessage: vi.fn(),
    emitMessagesRead: vi.fn(),
    server: { to: () => ({ emit: vi.fn() }) },
  };

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new TeamChatService(
      db.repository(TeamConversation),
      db.repository(TeamMessage),
      db.repository(User),
      db.repository(UserFile),
      gateway as unknown as TeamChatGateway,
    );
    tenantId = (await db.tenant()).id;
    users = [await db.user(tenantId), await db.user(tenantId), await db.user(tenantId), await db.user(tenantId)];
  });
  afterAll(() => db?.close());

  const listOf = async (user: User) => service.getConversations(tenantId, user.id);

  it('counts unread group messages for each member', async () => {
    const [sender, reader, late, outsider] = users;
    const group = await service.createGroup(tenantId, sender.id, 'Sales', [reader.id, late.id]);
    expect(await listOf(outsider)).toEqual([]);
    expect((await listOf(late))[0]).toMatchObject({ id: group.id, unreadCount: 1 });

    const sent = await service.sendMessage(tenantId, sender.id, {
      conversation_id: group.id,
      content: 'Offer',
      type: TeamMessageType.FILE,
      attachment_name: 'offer.pdf',
    });
    expect(sent).toMatchObject({ content: 'Offer', senderName: sender.name, attachmentName: 'offer.pdf', isRead: false });
    await service.markAsRead(tenantId, reader.id, group.id);
    expect((await listOf(sender))[0].unreadCount).toBe(0);
    expect((await listOf(reader))[0].unreadCount).toBe(0);
    expect((await listOf(late))[0]).toMatchObject({
      unreadCount: 2,
      lastMessageSenderId: sender.id,
      lastMessageType: TeamMessageType.FILE,
    });
    await expect(
      service.sendMessage(tenantId, outsider.id, { conversation_id: group.id, content: 'x' }),
    ).rejects.toThrow('غير مصرح');
  });

  it('gives the file of a message to members of the conversation only', async () => {
    const [sender, reader, , outsider] = users;
    const group = await service.createGroup(tenantId, sender.id, 'Files', [reader.id]);
    const send = (dto: object) => service.sendMessage(tenantId, sender.id, { conversation_id: group.id, content: '', ...dto });
    const { id } = await send({ type: TeamMessageType.FILE, attachment_url: '../secret/offer.pdf', attachment_name: 'offer.pdf' });

    const { file } = await service.findAttachment(tenantId, reader.id, id);
    expect(file).toBe('team-chat/offer.pdf');
    await expect(service.findAttachment(tenantId, outsider.id, id)).rejects.toThrow('المرفق غير موجود');
    await expect(service.saveAttachmentToFileManager(tenantId, outsider.id, id)).rejects.toThrow('المرفق غير موجود');
    const other = await db.tenant();
    await expect(service.findAttachment(other.id, reader.id, id)).rejects.toThrow();
    const text = await send({ content: 'x' });
    await expect(service.findAttachment(tenantId, reader.id, text.id)).rejects.toThrow('المرفق غير موجود');
  });

  it('keeps one direct conversation for two people, whoever starts it', async () => {
    const [, one, , two] = users;
    const first = await service.getOrCreateDirectConversation(tenantId, one.id, two.id);
    const second = await service.getOrCreateDirectConversation(tenantId, two.id, one.id);
    expect(second.id).toBe(first.id);
    expect(second.otherUser!.name).toBe(one.name);

    await service.sendMessage(tenantId, one.id, { conversation_id: first.id, content: 'Hi' });
    expect((await listOf(two))[0]).toMatchObject({ id: first.id, unreadCount: 1, lastMessageText: 'Hi' });
    await service.markAsRead(tenantId, two.id, first.id);
    expect((await listOf(two))[0].unreadCount).toBe(0);
    const unread = await db.repository(TeamMessage).count({
      where: { tenant_id: tenantId, conversation_id: first.id, is_read: false },
    });
    expect(unread).toBe(0);
  });
});
