import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { type AccountLevel, defineAbilityFor, type Permission } from '@hala/shared';
import { type Principal } from '../../common/auth.types.js';
import { runInTenant } from '../../common/tenant-context.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
import { accountSchema } from '../whatsapp-accounts/account.schema.js';
import { contactSchema, conversationSchema, waLabelChatSchema, waLabelSchema } from './inbox.schema.js';
import { InboxService } from './inbox.service.js';

const oid = () => new Types.ObjectId();

describe('WhatsApp labels access', () => {
  const tenantId = oid(); const otherTenantId = oid(); const account = oid(); const hidden = oid(); const foreign = oid();
  const labels = { vip: oid(), hidden: oid(), foreign: oid(), deleted: oid(), unread: oid() };
  const chats = { labeled: oid(), plain: oid(), unassigned: oid(), hidden: oid() };
  const userId = oid().toString();
  let mongo: MongoMemoryServer; let connection: mongoose.Connection; let service: InboxService;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 120_000 } });
    connection = await mongoose.createConnection(mongo.getUri()).asPromise();
    service = Object.create(InboxService.prototype) as InboxService;
    const models = { contacts: connection.model('Contact', contactSchema), conversations: connection.model('Conversation', conversationSchema),
      accounts: connection.model('WhatsAppAccount', accountSchema), waLabels: connection.model('WaLabel', waLabelSchema),
      waLabelChats: connection.model('WaLabelChat', waLabelChatSchema) };
    for (const [name, model] of Object.entries(models)) Reflect.set(service, name, model);
    await models.accounts.collection.insertMany([{ _id: account, tenantId }, { _id: hidden, tenantId }, { _id: foreign, tenantId: otherTenantId }]);
    const label = (_id: Types.ObjectId, accountId: Types.ObjectId, labelId: string, name: string, extra = {}) =>
      ({ _id, tenantId: accountId === foreign ? otherTenantId : tenantId, accountId, labelId, name, color: 1, deleted: false, ...extra });
    await models.waLabels.collection.insertMany([label(labels.vip, account, '1', 'VIP', { type: 5 }), label(labels.hidden, hidden, '1', 'Hidden'),
      label(labels.foreign, foreign, '1', 'Foreign'), label(labels.deleted, account, '2', 'Old', { deleted: true }),
      label(labels.unread, account, '3', 'Unread', { type: 1 })]);
    const contacts = { labeled: oid(), plain: oid(), unassigned: oid() };
    await models.contacts.collection.insertMany([
      { _id: contacts.labeled, tenantId, waId: '111@lid', lid: '111@lid', phoneE164: '+201000000001', tags: [] },
      { _id: contacts.plain, tenantId, waId: '201000000002@s.whatsapp.net', tags: [] },
      { _id: contacts.unassigned, tenantId, waId: '333@lid', lid: '333@lid', tags: [] }]);
    const chat = (_id: Types.ObjectId, accountId: Types.ObjectId, contactId: Types.ObjectId, assignedUserId: Types.ObjectId | null) =>
      ({ _id, tenantId, accountId, contactId, assignedUserId, status: 'open', lastMessageAt: new Date(), lastMessagePreview: '',
        lastMessageType: 'text', lastMessageDirection: 'in', unreadCount: 0 });
    await models.conversations.collection.insertMany([chat(chats.labeled, account, contacts.labeled, new Types.ObjectId(userId)),
      chat(chats.plain, account, contacts.plain, null), chat(chats.unassigned, account, contacts.unassigned, oid()),
      chat(chats.hidden, hidden, contacts.labeled, null)]);
    await models.waLabelChats.collection.insertMany([[account, '201000000001@s.whatsapp.net'], [account, '333@lid'], [hidden, '111@lid']]
      .map(([accountId, chatId]) => ({ tenantId, accountId, labelId: '1', chatId })));
  }, 120_000);
  afterAll(async () => { await connection?.close(); await mongo?.stop(); });

  const user = (permissions: Permission[], accountId = account, level: AccountLevel = 'reply') => ({ id: userId, tenantId: tenantId.toString(),
    ability: defineAbilityFor({ id: userId, tenantId: tenantId.toString() }, { permissions }, [{ accountId: accountId.toString(), level }]) }) as unknown as Principal;
  const supervisor = user(['conversations:read', 'conversations:read_all']);
  const inTenant = <T>(work: () => Promise<T>) => runInTenant(tenantId.toString(), work);
  const filtered = async (principal: Principal, label: Types.ObjectId) =>
    (await inTenant(() => service.list(principal, { waLabel: label.toString() }))).items;

  it('lists only usable labels of numbers the user can read', async () => {
    const result = await inTenant(() => service.listWaLabels(supervisor));
    expect(result.items).toEqual([{ _id: labels.vip.toString(), accountId: account.toString(), labelId: '1', name: 'VIP', color: 1 }]);
    expect((await inTenant(() => service.listWaLabels(user([])))).items).toEqual([]);
  });

  it('filters by label inside the conversation scope and matches chats by phone number or LID', async () => {
    const items = await filtered(supervisor, labels.vip);
    expect(items.map(item => item._id).sort()).toEqual([chats.labeled, chats.unassigned].map(String).sort());
    expect(items.every(item => item.waLabelIds?.join() === '1')).toBe(true);
    expect((await inTenant(() => service.list(supervisor, {}))).items.find(item => item._id === chats.plain.toString())?.waLabelIds).toEqual([]);
    expect((await filtered(user(['conversations:read']), labels.vip)).map(item => item._id)).not.toContain(chats.unassigned.toString());
    for (const label of [labels.hidden, labels.foreign, labels.deleted, labels.unread]) expect(await filtered(supervisor, label)).toEqual([]);
  });

  it('sends live label changes only to people who can read the conversation', async () => {
    const client = (principal: Principal, tenant = tenantId) => ({ rooms: new Set([`account:${account.toString()}`]), emit: vi.fn(),
      data: { tenantId: tenant.toString(), ability: principal.ability } });
    const allowed = client(supervisor); const other = client(user(['conversations:read', 'conversations:read_all'], hidden)); const outsider = client(supervisor, otherTenantId);
    const gateway = Object.create(RealtimeGateway.prototype) as RealtimeGateway;
    Reflect.set(gateway, 'server', { sockets: new Map([allowed, other, outsider].entries()) });
    Reflect.set(gateway, 'conversations', connection.model('Conversation'));
    const event = { type: 'conversation.labels', tenantId: tenantId.toString(), accountId: account.toString(), conversationId: chats.unassigned.toString(), waLabelIds: ['1'] };
    await (Reflect.get(gateway, 'broadcastConversationDetail') as (value: typeof event) => Promise<void>).call(gateway, event);
    expect(allowed.emit).toHaveBeenCalledWith('conversation:labels', event);
    expect(other.emit).not.toHaveBeenCalled(); expect(outsider.emit).not.toHaveBeenCalled();
  });
});
