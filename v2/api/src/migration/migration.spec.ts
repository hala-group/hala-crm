import { createHash, randomBytes } from 'node:crypto';
import mongoose, { type Connection, Types } from 'mongoose';
import type { FileStore } from '../common/storage/file-store';
import { SecretBox } from '../common/utils/secret-box.util';
import { runAsSystem } from '../database';
import type { EntityClass } from '../database/entity';
import { openTestDatabase, type TestDatabase, testUri } from '../../test/support/database';
import { Customer } from '../modules/customers/entities/customer.entity';
import { DirectoryRecord } from '../modules/directory/entities/directory-record.entity';
import { DomainMember } from '../modules/domains/entities/domain-member.entity';
import { Domain } from '../modules/domains/entities/domain.entity';
import { EmailMailbox, EmailMessage } from '../modules/emails/entities/email.entities';
import { Conversation } from '../modules/inbox/entities/conversation.entity';
import { Message } from '../modules/inbox/entities/message.entity';
import { LeadNote } from '../modules/leads/entities/lead-note.entity';
import { Lead } from '../modules/leads/entities/lead.entity';
import { Tenant } from '../modules/tenants/entities/tenant.entity';
import { User, UserRole } from '../modules/users/entities/user.entity';
import { WhatsappAccount } from '../modules/whatsapp/entities/whatsapp-account.entity';
import { WhatsappAuthKey } from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { AuthStateStore } from '../worker/providers/baileys/auth-state.store';
import type { Choices } from './choices';
import { Migration, type Mode } from './migration';
import { type Old, Source } from './source';

const id = () => new Types.ObjectId();
const day = (number: number) => new Date(Date.UTC(2026, 10, number, 9));
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const oldSecrets = new SecretBox(randomBytes(32).toString('base64'));
const newSecrets = new SecretBox(randomBytes(32).toString('base64'));

describe('moving the data of the current system', () => {
  let target: TestDatabase;
  let old: Connection;
  let oldFiles: Map<string, Buffer>;
  let files: Map<string, Buffer>;
  let ids: ReturnType<typeof newIds>;

  const newIds = () => ({
    tenant: id(), ownerRole: id(), agentRole: id(), viewerRole: id(), owner: id(), agent: id(), viewer: id(), invited: id(),
    visas: id(), software: id(), mona: id(), monaHidden: id(), karim: id(), group: id(), member: id(),
    monaTalk: id(), hiddenTalk: id(), softwareTalk: id(), groupTalk: id(), photo: id(), lost: id(), mailbox: id(), attachment: id(), email: id(),
  });
  const add = async (collection: string, ...records: Old[]) => {
    const stamped = records.map((record) => ({ _id: id(), tenantId: ids.tenant, createdAt: day(1), updatedAt: day(2), ...record }));
    await old.db!.collection(collection).insertMany(stamped);
    return stamped.map(({ _id }) => _id);
  };
  const message = (values: Old) => ({
    accountId: ids.visas, conversationId: ids.monaTalk, contactId: ids.mona, waMessageId: randomBytes(8).toString('hex').toUpperCase(),
    direction: 'in', type: 'text', status: 'delivered', timestamp: day(3), statusHistory: [], ...values,
  });

  const choices = (): Partial<Choices> => ({
    numbers: { [String(ids.visas)]: { label: '', domain: 'تأشيرات' }, [String(ids.software)]: { label: '', domain: 'برمجيات' } },
    roles: { viewer: UserRole.SALES_REP },
    mailbox_domain: 'برمجيات',
  });
  const store: FileStore = {
    write: async (file, bytes) => void files.set(file, bytes),
    read: async (file) => files.get(file) ?? null,
    open: async () => null,
    remove: async (file) => void files.delete(file),
  };
  const run = (mode: Mode, given: Partial<Choices> = choices(), withFiles = true) => new Migration({
    source: new Source(old.db!), database: target.database, choices: given, store, oldSecrets, newSecrets,
    files: withFiles ? async (_driver, key) => oldFiles.get(key) ?? null : null,
  }, mode).run();
  const stored = <T extends object>(entity: EntityClass<T>) => runAsSystem(() => target.repository(entity).find());
  const one = async <T extends { id: string }>(entity: EntityClass<T>, wanted: unknown) =>
    (await stored(entity)).find((record) => record.id === String(wanted))!;

  beforeEach(async () => {
    target = await openTestDatabase();
    old = await mongoose.createConnection(testUri()).asPromise();
    [oldFiles, files, ids] = [new Map(), new Map(), newIds()];
    const photo = Buffer.from('photo');
    oldFiles.set('t/a/photo/original', photo).set('t/email/original', Buffer.from('source')).set('t/email/attachment', Buffer.from('pdf'));

    await old.db!.collection('tenants').insertOne({ _id: ids.tenant, slug: 'hala', name: 'Hala', createdAt: day(1), updatedAt: day(1) });
    await add('roles',
      { _id: ids.ownerRole, key: 'owner', name: 'Owner', permissions: ['accounts:access_all'] },
      { _id: ids.agentRole, key: 'agent', name: 'Agent', permissions: [] },
      { _id: ids.viewerRole, key: 'viewer', name: 'Viewer', permissions: [] },
      { key: 'supervisor', name: 'Unused', permissions: [] });
    await add('users',
      { _id: ids.owner, email: 'owner@hala.test', name: 'المدير', roleId: ids.ownerRole, status: 'active', passwordHash: '$argon2id$owner' },
      { _id: ids.agent, email: 'agent@hala.test', name: 'سارة', roleId: ids.agentRole, status: 'active', passwordHash: '$argon2id$agent' },
      { _id: ids.viewer, email: 'viewer@hala.test', name: 'علي', roleId: ids.viewerRole, status: 'suspended', passwordHash: '$argon2id$viewer' },
      { _id: ids.invited, email: 'invited@hala.test', name: 'جديد', roleId: ids.agentRole, status: 'invited' });
    await add('whatsapp_accounts',
      { _id: ids.visas, label: 'التأشيرات', phoneNumber: '+201000000001', provider: 'baileys', status: 'connected' },
      { _id: ids.software, label: 'البرمجيات', ownJid: '201000000002:7@s.whatsapp.net', provider: 'baileys', isDisabled: true });
    await add('whatsapp_account_members',
      { accountId: ids.visas, userId: ids.agent, level: 'reply' }, { accountId: ids.visas, userId: ids.viewer, level: 'view' });
    await add('contacts',
      {
        _id: ids.mona, waId: '201000000100@s.whatsapp.net', lid: '555@lid', phoneE164: '+201000000100', displayName: 'منى', pushName: 'Mona',
        emails: ['Mona@Test.com', 'mona@work.test'], tags: ['مهم'], customFields: { المدينة: 'القاهرة' }, isGroup: false,
      },
      { _id: ids.monaHidden, waId: '555@lid', pushName: 'M', tags: [], customFields: {}, isGroup: false },
      { _id: ids.karim, waId: '777@lid', pushName: 'Karim', tags: [], customFields: {}, isGroup: false },
      { _id: ids.group, waId: '1203@g.us', displayName: 'مجموعة', isGroup: true },
      { _id: ids.member, waId: '201000000300@s.whatsapp.net', isGroup: false, tags: [], customFields: {} });
    const talk = { status: 'open', lastMessageType: 'text', lastMessageDirection: 'in', lastMessagePreview: '', accountId: ids.visas };
    await add('conversations',
      { ...talk, _id: ids.monaTalk, contactId: ids.mona, lastMessageAt: day(5), unreadCount: 2, assignedUserId: ids.agent },
      { ...talk, _id: ids.hiddenTalk, contactId: ids.monaHidden, lastMessageAt: day(4), unreadCount: 1 },
      { ...talk, _id: ids.softwareTalk, contactId: ids.karim, accountId: ids.software, lastMessageAt: day(4), unreadCount: 0, status: 'archived' },
      { ...talk, _id: ids.groupTalk, contactId: ids.group, lastMessageAt: day(4), unreadCount: 9 });
    const file = { accountId: ids.visas, mimeType: 'image/jpeg', storageDriver: 'hostinger', status: 'ready' };
    await add('media',
      { ...file, _id: ids.photo, storageKey: 't/a/photo/original', sha256: sha(photo), fileName: 'photo.jpg' },
      { ...file, _id: ids.lost, storageKey: 't/a/lost/original' });
  });
  afterEach(async () => {
    await old.dropDatabase();
    await old.close();
    await target.close();
  });

  it('asks what it cannot know and copies nothing before the answers', async () => {
    await add('email_mailboxes', { host: 'imap.test' });
    const { questions, choices: file } = await run('check', {});
    expect(questions.sort()).toEqual([`numbers.${ids.software}.domain`, `numbers.${ids.visas}.domain`, 'roles.viewer', 'mailbox_domain'].sort());
    expect(file.numbers[String(ids.software)]).toEqual({ label: 'البرمجيات', ends_with: '0002', state: 'disabled', conversations: 1, domain: null });
    expect(file).toMatchObject({ roles: { owner: 'admin', agent: 'sales_rep', viewer: null }, mailbox_domain: null });
    expect((await run('copy', {})).questions).toHaveLength(4);
    expect(await stored(Tenant)).toEqual([]);
  });

  it('moves the company, its users and their access', async () => {
    const report = await run('copy');
    expect(report.problems).toEqual({});
    expect(await stored(Tenant)).toMatchObject([{ id: String(ids.tenant), name: 'Hala', slug: 'hala' }]);
    expect(await one(User, ids.owner)).toMatchObject({ role: 'admin', is_active: true, password_hash: '$argon2id$owner' });
    expect(await one(User, ids.agent)).toMatchObject({ role: 'sales_rep', email: 'agent@hala.test' });
    expect(await one(User, ids.viewer)).toMatchObject({ is_active: false });
    expect(await one(User, ids.invited)).toMatchObject({ is_active: false, password_hash: '!' });
    const domains = new Map((await stored(Domain)).map(({ name, id: domain }) => [name, domain]));
    expect([...domains.keys()].sort()).toEqual(['برمجيات', 'تأشيرات']);
    expect(await one(WhatsappAccount, ids.visas)).toMatchObject({
      domain_id: domains.get('تأشيرات'), phone_number: '+201000000001', connection: 'unlinked', status: 'active', is_default: true,
    });
    expect(await one(WhatsappAccount, ids.software)).toMatchObject({ phone_number: '+201000000002', status: 'inactive', is_default: false });
    const members = await stored(DomainMember);
    expect(members).toHaveLength(2);
    expect(members.find(({ user_id }) => user_id === String(ids.agent))).toMatchObject({
      domain_id: domains.get('تأشيرات'), all_accounts: false, account_ids: [String(ids.visas)],
    });
    expect(report.notes).toMatchObject({ 'users who could only view a number and can reply in v2': 1 });
  });

  it('uses the administrator and the domains that v2 has already', async () => {
    const tenant = await target.tenant({ slug: 'other' });
    const admin = await target.user(tenant.id, { email: 'Owner@hala.test', role: UserRole.ADMIN }, false);
    const visas = await target.domain(tenant.id, { name: 'تأشيرات' });
    await add('follow_ups', {
      accountId: ids.visas, contactId: ids.mona, ownerUserId: ids.owner, ownerName: 'المدير', createdByUserId: ids.owner, dueAt: day(9), note: 'اتصال', status: 'open',
    });
    expect((await run('copy')).problems).toEqual({});
    expect(await stored(Tenant)).toHaveLength(1);
    expect((await stored(User)).filter(({ role }) => role === UserRole.ADMIN).map((user) => user.id)).toEqual([admin.id]);
    expect(await one(WhatsappAccount, ids.visas)).toMatchObject({ domain_id: visas.id, tenant_id: tenant.id });
    expect((await stored(Lead))[0].assigned_to).toBe(admin.id);
  });

  it('makes one customer and one conversation of the same person', async () => {
    await add('messages', message({ text: 'one' }), message({ text: 'two', conversationId: ids.hiddenTalk, contactId: ids.monaHidden }));
    const { notes } = await run('copy');
    const customers = await stored(Customer);
    expect(customers.map(({ phone }) => phone).sort()).toEqual(['+201000000100', 'lid:777']);
    expect(await one(Customer, ids.mona)).toMatchObject({
      name: 'منى', email: 'mona@test.com', other_emails: ['mona@work.test'], country: 'EG', created_at: day(1),
    });
    expect(await stored(Conversation)).toHaveLength(2);
    expect(await one(Conversation, ids.monaTalk)).toMatchObject({ unread_count: 3, assigned_to: String(ids.agent), last_message_at: day(5), status: 'open' });
    expect(await one(Conversation, ids.softwareTalk)).toMatchObject({ status: 'closed', phone_number: 'lid:777' });
    expect((await stored(Message)).map(({ conversation_id }) => conversation_id)).toEqual([String(ids.monaTalk), String(ids.monaTalk)]);
    expect(notes).toMatchObject({ groups: 1, 'contacts without a conversation': 1, 'conversations of groups, or without a contact or number': 1 });
  });

  it('leaves statuses, channels and broadcast lists behind, and names a person without a number', async () => {
    const chats = await add('contacts', ...['status@broadcast', '12@newsletter', '34@broadcast', '0@s.whatsapp.net', 'unknown@hosted'].map((waId) => ({ waId, isGroup: false })));
    await add('conversations', ...chats.map((contactId) => ({ contactId, accountId: ids.visas, status: 'open', lastMessageAt: day(4), unreadCount: 0 })));
    const { notes, problems } = await run('copy');
    expect(notes).toMatchObject({ 'statuses, channels, broadcast lists and WhatsApp itself': 4, 'contacts without a number': 1 });
    expect(problems).toEqual({ contact_without_number: [String(chats[4])] });
  });

  it('takes the other contacts along when the file names a domain for them', async () => {
    expect((await run('copy', { ...choices(), other_contacts_domain: 'تأشيرات' })).problems).toEqual({});
    expect(await one(Customer, ids.member)).toMatchObject({ phone: '+201000000300' });
  });

  it('shows messages as v2 does and never sends what was waiting', async () => {
    const [place, waiting, sent, deleted, photo, lost, voice] = await add('messages',
      message({ type: 'location', location: { lat: 1, lng: 2, name: 'مكتب' } }),
      message({ direction: 'out', status: 'pending', text: 'متأخرة' }),
      message({ direction: 'out', status: 'read', text: 'مقروءة' }),
      message({ type: 'image', mediaId: ids.photo, revokedAt: day(4), caption: 'سر' }),
      message({ type: 'image', mediaId: ids.photo, caption: 'صورة' }),
      message({ type: 'image', mediaId: ids.lost }),
      message({ type: 'voice' }),
      message({ type: 'reaction', reaction: { targetWaMessageId: 'x', emoji: '👍' } }),
      message({ conversationId: ids.groupTalk, contactId: ids.group, text: 'group' }));
    const { notes, problems } = await run('copy');
    expect(problems).toEqual({});
    expect(await stored(Message)).toHaveLength(7);
    expect((await one(Message, place)).content).toBe('📍 موقع\nمكتب\nhttps://maps.google.com/?q=1,2');
    expect(await one(Message, waiting)).toMatchObject({ status: 'failed', direction: 'outbound', created_at: day(3) });
    expect(await one(Message, sent)).toMatchObject({ status: 'read', error: null });
    expect(await one(Message, deleted)).toMatchObject({ content: 'تم حذف هذه الرسالة', content_type: 'text', media_file: null });
    const shown = await one(Message, photo);
    expect(shown).toMatchObject({ content: 'صورة', content_type: 'image', media_state: 'ready', media_name: 'photo.jpg' });
    expect(files.get(`media/${shown.media_file}`)?.toString()).toBe('photo');
    expect(await one(Message, lost)).toMatchObject({ media_state: 'failed', media_file: null });
    expect(await one(Message, voice)).toMatchObject({ content_type: 'audio', media_state: 'failed' });
    expect((await stored(Message)).some(({ status, media_state }) => status === 'pending' || media_state === 'pending')).toBe(false);
    expect(notes).toMatchObject({
      'messages that were waiting to be sent, now marked as failed': 1, 'reactions, votes and notices of WhatsApp': 1,
      'messages of groups or missing conversations': 1, 'files that the old storage no longer has': 1, 'messages whose file is missing': 2,
    });
  });

  it('turns follow-ups and what employees wrote into a lead', async () => {
    const followUp = { accountId: ids.visas, contactId: ids.mona, ownerUserId: ids.agent, ownerName: 'سارة', createdByUserId: ids.owner };
    await add('follow_ups',
      { ...followUp, dueAt: day(20), note: 'لاحقاً', status: 'open' },
      { ...followUp, dueAt: day(10), note: 'أولاً', status: 'open', reminderNotification: { dueAt: day(10), notifiedAt: day(11) } },
      { ...followUp, dueAt: day(2), note: 'انتهت', status: 'completed', outcome: 'no_answer' });
    await run('copy');
    const [lead, ...others] = await stored(Lead);
    expect(others).toEqual([]);
    expect(lead).toMatchObject({
      customer_id: String(ids.mona), assigned_to: String(ids.agent), follow_up_at: day(10), reminder_note: 'أولاً', reminder_sent_at: day(11), created_at: day(1),
    });
    expect((await one(Conversation, ids.monaTalk)).lead_id).toBe(lead.id);
    const notes = (await stored(LeadNote)).map(({ content }) => content);
    expect(notes).toHaveLength(4);
    expect(notes.filter((note) => note.includes('لم يرد'))).toHaveLength(1);
    expect(notes).toContain('الوسوم: مهم\nالمدينة: القاهرة');
  });

  it('moves the directories and the e-mail', async () => {
    const [company] = await add('companies', {
      accountId: ids.software, companyName: 'النور', country: 'مصر', sector: 'تجارة', whatsapp: '0100', normalizedWhatsApp: '201000000400',
      email: 'A@b.test', normalizedEmail: 'a@b.test', ownerUserId: ids.agent, importBatchId: id(), importRowNumber: 2, sourceName: 'x.xlsx',
    });
    const [person] = await add('individuals', { accountId: ids.visas, fullName: 'هدى', service: 'تأشيرة', importBatchId: id(), importRowNumber: 1 });
    await add('email_mailboxes', {
      _id: ids.mailbox, host: 'imap.test', imapPort: 993, smtpHost: 'smtp.test', smtpPort: 465, username: 'u', passwordEnc: oldSecrets.encrypt('mail password'),
      fromAddress: 'info@hala.test', enabled: true, activatedAt: day(1), uidValidity: '9', lastUid: 41,
    });
    const mail = { mailboxId: ids.mailbox, fromEmail: 'mona@test.com', toEmails: ['info@hala.test'], subject: 's', text: 't', timestamp: day(6), attachments: [], matchStatus: 'matched' };
    await add('email_messages', {
      ...mail, _id: ids.email, direction: 'in', status: 'received', sourceHash: 'hash', contactId: ids.mona, sourceStorageKey: 't/email/original', sourceStorageDriver: 'hostinger',
      attachments: [{ _id: ids.attachment, fileName: 'a.pdf', mimeType: 'application/pdf', size: 3, storageKey: 't/email/attachment', storageDriver: 'hostinger' }],
    }, { ...mail, direction: 'out', status: 'queued', clientMessageId: 'c1', inReplyToEmailMessageId: ids.email, sentByUserId: ids.agent, contactId: ids.mona },
    { ...mail, direction: 'in', status: 'received', sourceHash: 'hash2', matchStatus: 'unmatched' });

    expect((await run('copy')).problems).toEqual({});
    expect(await one(DirectoryRecord, company)).toMatchObject({
      kind: 'company', name: 'النور', detail: 'تجارة', whatsapp: '+201000000400', email: 'a@b.test', owner_id: String(ids.agent), source_name: 'x.xlsx',
    });
    expect(await one(DirectoryRecord, person)).toMatchObject({ kind: 'individual', name: 'هدى', detail: 'تأشيرة', country: null });
    const mailbox = await one(EmailMailbox, ids.mailbox);
    expect(mailbox).toMatchObject({ is_active: false, last_uid: 41, uid_validity: '9', activated_at: day(1) });
    expect(newSecrets.decrypt(mailbox.password)).toBe('mail password');
    const emails = await stored(EmailMessage);
    expect(emails.map(({ key, status, customer_id }) => [key, status, customer_id])).toEqual(expect.arrayContaining([
      ['hash', 'received', String(ids.mona)], ['reply:c1', 'failed', String(ids.mona)], ['hash2', 'received', null],
    ]));
    const received = emails.find(({ key }) => key === 'hash')!;
    expect(received.attachments).toMatchObject([{ name: 'a.pdf', size: 3 }]);
    expect(files.get(received.attachments[0].file)?.toString()).toBe('pdf');
    expect((await one(Customer, ids.mona)).domain_ids).toHaveLength(2);
  });

  it('can run again: news arrive, nothing doubles, settings of v2 stay, the old database is untouched', async () => {
    const [first] = await add('messages', message({ direction: 'out', status: 'sent', text: 'one' }));
    const fingerprint = async () => (await old.db!.command({ dbHash: 1 })).md5;
    const before = await fingerprint();
    await run('check');
    await run('copy');
    expect((await run('verify')).problems).toEqual({});
    expect(await fingerprint()).toBe(before);

    await runAsSystem(() => target.repository(User).update({ id: String(ids.agent) }, { role: UserRole.SALES_SUPERVISOR }));
    await old.db!.collection('messages').updateOne({ _id: first }, { $set: { status: 'read' } });
    await add('messages', message({ text: 'two' }));
    const stale = await run('verify');
    expect(stale.problems.different).toEqual([`messages/${first} (status)`]);
    expect(stale.problems.missing).toHaveLength(1);

    expect((await run('copy')).problems).toEqual({});
    expect((await run('verify')).problems).toEqual({});
    expect((await stored(Message)).map(({ status }) => status).sort()).toEqual(['delivered', 'read']);
    expect((await one(User, ids.agent)).role).toBe('sales_supervisor');
    expect(await stored(DomainMember)).toHaveLength(2);
  });

  it('can leave the files out of a trial and bring them later', async () => {
    const [shown] = await add('messages', message({ type: 'image', mediaId: ids.photo }));
    const first = await run('copy', choices(), false);
    expect(first).toMatchObject({ problems: {}, notes: { 'files left out on request': 2 } });
    expect(await one(Message, shown)).toMatchObject({ media_state: 'failed', media_file: null });
    expect((await run('verify', choices(), false)).problems).toEqual({});
    expect((await run('copy')).problems).toEqual({});
    expect(await one(Message, shown)).toMatchObject({ media_state: 'ready' });
  });

  it('notices a file that was changed or lost after the copy', async () => {
    await run('copy');
    files.set(`media/old-${ids.photo}.jpg`, Buffer.from('other'));
    oldFiles.set('t/a/lost/original', Buffer.from('found again'));
    expect((await run('verify')).problems).toEqual({ different: [`media/old-${ids.photo}.jpg`], missing: [`media/old-${ids.lost}.jpg`] });
  });

  it('refuses once v2 is in use', async () => {
    await run('copy');
    await runAsSystem(() => target.repository(WhatsappAccount).update({ id: String(ids.visas) }, { connected_at: new Date() }));
    await expect(run('copy')).rejects.toThrow('in use');
    expect((await run('verify')).problems).toEqual({});
  });

  it('names records that do not fit without quoting them', async () => {
    const [bad] = await add('messages', message({ status: 'strange-secret', direction: 'out' }));
    expect((await run('copy')).problems).toEqual({ not_valid: [`messages/${bad} (status)`] });
  });

  describe('only the users and the numbers', () => {
    const newKey = randomBytes(32).toString('base64');
    const only = (mode: Mode) => new Migration({
      source: new Source(old.db!), database: target.database, choices: { roles: { viewer: UserRole.SALES_REP } }, store, files: null,
      oldSecrets, newSecrets: new SecretBox(newKey), onlyUsersAndNumbers: true,
    }, mode).run();
    /** As the current system stores it: the same parts, but apart. */
    const seal = (value: unknown) => {
      const bytes = Buffer.from(oldSecrets.encrypt(JSON.stringify(value)), 'base64');
      return [bytes.subarray(0, 12), bytes.subarray(12, 28), bytes.subarray(28)].map((part) => part.toString('base64')).join('.');
    };
    const link = (accountId: unknown, phone: string) => add('wa_auth_states',
      { accountId, key: 'creds', valueEnc: seal({ me: { id: `${phone}:7@s.whatsapp.net` }, noiseKey: { type: 'Buffer', data: 'AQID' } }) },
      { accountId, key: 'session:555.0', valueEnc: seal({ old: true }) },
      { accountId, key: 'sender-key:1203@g.us::555_1::2', valueEnc: seal({ group: true }) });
    const keysOf = async (accountId: unknown) => (await new AuthStateStore(
      target.repository(WhatsappAuthKey), { assertOwned: async () => undefined } as any, { get: () => newKey } as any,
    ).load({ id: String(accountId), tenantId: (await stored(Tenant))[0]!.id }, 1)).state;

    it('moves them with the links, so that no code has to be scanned', async () => {
      await link(ids.visas, '201000000001');
      const report = await only('copy');
      expect(report).toMatchObject({ questions: [], problems: {}, moved: { users: 4, linked_numbers: 1 } });
      const { creds, keys } = await keysOf(ids.visas);
      expect(creds.me!.id).toBe('201000000001:7@s.whatsapp.net');
      expect(creds.noiseKey).toEqual(Buffer.from([1, 2, 3]));
      expect(await keys.get('session', ['555.0', '555_1.0'])).toEqual({ '555.0': { old: true }, '555_1.0': { old: true } });
      expect(await keys.get('sender-key', ['1203@g.us::555_1::2'])).toEqual({ '1203@g.us::555_1::2': { group: true } });
      expect(await one(WhatsappAccount, ids.visas)).toMatchObject({ connection: 'reconnecting', status: 'active', phone_number: '+201000000001' });
      expect(await one(WhatsappAccount, ids.software)).toMatchObject({ connection: 'unlinked', status: 'inactive' });
      expect((await stored(Domain)).map(({ name }) => name).sort()).toEqual(['البرمجيات', 'التأشيرات']);
      for (const entity of [Customer, Conversation, Message, Lead]) expect(await stored(entity as EntityClass<any>)).toEqual([]);
      expect((await only('verify')).problems).toEqual({});
      await expect(only('copy')).rejects.toThrow('in use');
    });

    it('gives a phone to one number only, and keeps numbers off that were off', async () => {
      const [stale] = await add('whatsapp_accounts', { label: 'قديم', phoneNumber: '+201000000001', provider: 'baileys', status: 'disconnected', lastConnectedAt: day(1) });
      const [off] = await add('whatsapp_accounts', { label: 'متوقف', provider: 'baileys', status: 'disconnected', desiredState: 'disconnected' });
      await old.db!.collection('whatsapp_accounts').updateOne({ _id: ids.visas }, { $set: { lastConnectedAt: day(4) } });
      await link(ids.visas, '201000000001');
      await link(stale, '201000000001');
      await link(off, '201000000009');
      expect((await only('copy')).problems).toEqual({});
      expect(await one(WhatsappAccount, stale)).toMatchObject({ connection: 'unlinked', phone_number: null });
      expect(await one(WhatsappAccount, off)).toMatchObject({ connection: 'reconnecting', status: 'inactive' });
    });

    it('links nothing when a session cannot be read', async () => {
      await link(ids.visas, '201000000001');
      await add('wa_auth_states', { accountId: ids.software, key: 'creds', valueEnc: 'AA==.AA==.AA==' });
      expect((await only('copy')).problems).toEqual({ session_cannot_be_read: [String(ids.software)] });
      expect((await one(WhatsappAccount, ids.visas)).connection).toBe('unlinked');
    });
  });
});
