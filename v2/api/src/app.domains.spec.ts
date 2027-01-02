import { io, Socket } from 'socket.io-client';
import { JwtService } from '@nestjs/jwt';
import { startTestApp } from '../test/support/app';
import { fillCompany } from '../test/support/company';
import { addressesOf, SEARCHES } from '../test/support/lists';
import { testEngine } from '../test/support/engine';
import { runAsTenant } from './database';
import { storeMedia } from './common/utils/media.util';
import { DirectoryRecord } from './modules/directory/entities/directory-record.entity';
import { EmailMailbox, EmailMessage } from './modules/emails/entities/email.entities';
import { Domain } from './modules/domains/entities/domain.entity';
import { InboxGateway } from './modules/inbox/inbox.gateway';
import { Conversation } from './modules/inbox/entities/conversation.entity';
import { Message, MessageContentType } from './modules/inbox/entities/message.entity';
import { LeadsService } from './modules/leads/leads.service';
import { LeadDistribution } from './modules/leads/entities/lead-distribution.entity';
import { LeadQueueItem } from './modules/leads/entities/lead-queue-item.entity';
import { Lead } from './modules/leads/entities/lead.entity';
import { Notification } from './modules/notifications/entities/notification.entity';
import { Order } from './modules/orders/entities/order.entity';
import { SessionService } from './modules/session/session.service';
import { User, UserRole } from './modules/users/entities/user.entity';
import { WhatsappAccount, WhatsAppConnection } from './modules/whatsapp/entities/whatsapp-account.entity';

type Part = Awaited<ReturnType<typeof fillCompany>>;

/** Lists of the company itself, which name its employees, their devices, accounts and settings. app.audience.spec.ts checks the last two. */
const companyWide = [
  '/attendance', '/calendar', '/tasks', '/team-chat', '/tenants', '/user-devices', '/users', '/files', '/drive', '/announcements', '/passwords',
];

describe('two domains of one company', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let engine: ReturnType<typeof testEngine>;
  let visas: Part;
  let software: Part;
  let admin: User;
  /** Works in both domains, but in "visas" with none of its numbers. */
  let both: User;
  let nobody: User;
  let colleague: User;
  let tenantId: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    api = await startTestApp();
    engine = testEngine(api.database);
    visas = await fillCompany(api.db, 'VISAMARK');
    tenantId = visas.tenant_id;
    software = await fillCompany(api.db, 'SOFTMARK', tenantId);
    admin = visas.admin;
    both = await api.db.user(tenantId, { name: 'both' }, false);
    await api.db.member(tenantId, visas.domain.id, both.id, []);
    await api.db.member(tenantId, software.domain.id, both.id);
    nobody = await api.db.user(tenantId, { name: 'nobody' }, false);
    colleague = await api.db.user(tenantId, { name: 'colleague' }, false);
    await api.db.member(tenantId, visas.domain.id, colleague.id);
  });
  afterEach(() => sockets.splice(0).forEach((socket) => socket.disconnect()));
  afterAll(() => api?.close());

  const send = async (method: string, path: string, user: User, body?: unknown, domainId?: string) => {
    const response = await api.request(method, path, user, body, domainId ? { 'x-domain-id': domainId } : {});
    return response;
  };
  const connect = (user: User) =>
    new Promise<Socket>((resolve, reject) => {
      const token = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: user.id, tenantId });
      const socket = io(`${api.url}/inbox`, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
      sockets.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  /** A message of a customer, stored the way the engine does it. */
  const incoming = (part: Part, address: string, text: string) =>
    engine.inbound.receive({ id: part.records.accounts.id, tenantId }, {
      id: `${address}-${text}`, address, name: 'Lina', outgoing: false, sentAt: new Date(), type: MessageContentType.TEXT, text,
    });

  const readsOf = (): [string, string, object?][] => [
    ...api.routes
      .filter(({ method, path }) => method === 'GET' && !path.includes(':'))
      .filter(({ path }) => !companyWide.some((start) => path.startsWith(start)))
      .flatMap(({ path }) => addressesOf(path))
      .map((path): [string, string] => ['GET', path]),
    ...SEARCHES.map(([path, body]): [string, string, object] => ['POST', path, body]),
  ];
  /** Which of the two domains appear in the lists and reports of a user. */
  const seenBy = async (user: User, domainId?: string) => {
    const seen: Record<string, string[]> = { VISAMARK: [], SOFTMARK: [] };
    const failed: string[] = [];
    await Promise.all(readsOf().map(async ([method, path, body]) => {
      const { status, text } = await send(method, path, user, body, domainId);
      if (status >= 500) failed.push(`${status} ${path} ${text}`);
      // Names of employees are known to the whole company.
      const content = text.replace(/(VISAMARK|SOFTMARK) (rep|admin)/g, '');
      for (const mark of Object.keys(seen)) if (content.includes(mark)) seen[mark].push(path);
    }));
    expect(failed).toEqual([]);
    return seen;
  };

  it('shows each user the lists, searches and reports of their own domains only', async () => {
    const [byAdmin, byRep, byOther, byNobody] = await Promise.all(
      [admin, visas.rep, software.rep, nobody].map((user) => seenBy(user)),
    );
    expect(byAdmin.VISAMARK.toSorted()).toEqual(byAdmin.SOFTMARK.toSorted());
    expect(byAdmin.VISAMARK).toEqual(expect.arrayContaining([
      '/customers', '/customers/search', '/customers/map-pins', '/leads', '/leads/search', '/orders', '/orders/search', '/payments/search',
      '/inbox/conversations', '/whatsapp/accounts', '/domains', '/audit-logs/search', '/audit-logs/export',
    ]));
    expect(byRep.SOFTMARK).toEqual([]);
    expect(byRep.VISAMARK).toEqual(expect.arrayContaining([
      '/customers', '/directory/search', '/emails', '/leads', '/leads/search', '/orders', '/orders/search', '/inbox/conversations', '/whatsapp/accounts',
      '/notifications/my-notifications', '/domains',
    ]));
    expect(byOther.VISAMARK).toEqual([]);
    expect(byOther.SOFTMARK.toSorted()).toEqual(byRep.VISAMARK.toSorted());
    expect(byNobody).toEqual({ VISAMARK: [], SOFTMARK: [] });
  }, 60_000);

  it('hides conversations of a domain from its members without the number', async () => {
    const seen = await seenBy(both);
    expect(seen.SOFTMARK).toEqual(expect.arrayContaining(['/customers', '/inbox/conversations', '/inbox/labels', '/whatsapp/accounts']));
    expect(seen.VISAMARK).toContain('/customers');
    expect(seen.VISAMARK).not.toContain('/inbox/conversations');
    expect(seen.VISAMARK).not.toContain('/inbox/labels');
    expect(seen.VISAMARK).not.toContain('/whatsapp/accounts');
    const { conversations, accounts, messages } = visas.records;
    await api.database.repository(Message).update({ id: messages.id, tenant_id: tenantId }, { media_file: await storeMedia(Buffer.from('x'), 'image/png') });
    expect((await send('GET', `/inbox/messages/${messages.id}/media`, both)).status).toBe(404);
    expect((await send('GET', `/inbox/messages/${messages.id}/media`, visas.rep)).status).toBe(200);
    expect((await send('GET', `/inbox/conversations/${conversations.id}/messages`, both)).status).toBe(404);
    expect((await send('POST', `/inbox/conversations/${conversations.id}/messages`, both, { content: 'x' })).status).toBe(404);
    const start = { phone_number: '+13139990000', content: 'x', whatsapp_account_id: accounts.id };
    expect((await send('POST', '/inbox/conversations', both, start)).status).toBe(400);
  });

  it('narrows lists to the chosen domain, and never widens them', async () => {
    const [chosen, foreign, broken] = await Promise.all([
      seenBy(admin, visas.domain.id), seenBy(visas.rep, software.domain.id), seenBy(admin, 'x'),
    ]);
    expect(chosen.SOFTMARK).toEqual([]);
    expect(chosen.VISAMARK).toContain('/leads');
    expect(foreign).toEqual({ VISAMARK: [], SOFTMARK: [] });
    expect(broken).toEqual({ VISAMARK: [], SOFTMARK: [] });
    const total = async (domainId?: string) =>
      (await send('GET', '/dashboard/summary', admin, undefined, domainId)).body.kpis.totalOrders;
    expect([await total(), await total(visas.domain.id)]).toEqual([2, 1]);
  }, 60_000);

  it('refuses every route that names a record of the other domain, and changes nothing there', async () => {
    const records = software.records as Record<string, { id: string }>;
    const recordFor = (path: string, parameter: string) => {
      if (path.startsWith('/inbox/')) return 'conversations';
      if (path.startsWith('/whatsapp/')) return 'accounts';
      if (parameter === 'customerId') return 'customers';
      if (path === '/emails/:id/link') return 'waitingEmail';
      return path.split('/')[1];
    };
    const kinds = ['customers', 'leads', 'orders', 'payments', 'inbox', 'whatsapp', 'notifications', 'domains', 'files', 'emails', 'email-mailboxes', 'lead-distributions'];
    const routes = api.routes.filter(({ path }) => /:\w*id\b/i.test(path) && kinds.includes(path.split('/')[1]));
    expect(routes.length).toBeGreaterThan(25);
    const before = await everythingIn(software);
    const opened: string[] = [];
    for (const { method, path } of routes) {
      const target = path.replace(/:(\w+)/g, (_, parameter: string) => records[recordFor(path, parameter)]?.id ?? 'x');
      for (const user of [visas.rep, colleague]) {
        const { status, text } = await send(method, target, user, method === 'GET' ? undefined : {});
        if (status < 400 || status >= 500 || text.includes('SOFTMARK')) opened.push(`${status} ${method} ${path} ${user.role}`);
      }
    }
    expect(opened).toEqual([]);
    expect(await everythingIn(software)).toBe(before);
  }, 60_000);

  const everythingIn = (part: Part) =>
    runAsTenant(tenantId, async () => {
      const all: unknown[] = [];
      for (const entity of [Lead, Order, Conversation, WhatsappAccount, Notification, DirectoryRecord, EmailMailbox, EmailMessage, LeadDistribution, LeadQueueItem])
        all.push(await api.database.repository<object>(entity).model.find({ domain_id: part.domain.id }).lean().exec());
      return JSON.stringify(all);
    });

  it('puts new records into a domain of the user, whose people they are for', async () => {
    const customer = { name: 'Omar', phone: '+13135557777' };
    const lead = (user: User, body: object) => send('POST', '/leads', user, { customer, ...body });
    expect((await lead(visas.rep, { domain_id: software.domain.id })).status).toBe(400);
    const newcomer = await api.db.user(tenantId, {}, false);
    expect((await lead(newcomer, {})).status).toBe(400);
    expect((await send('POST', '/customers', newcomer, { ...customer, city: 'x' })).status).toBe(400);
    expect((await lead(admin, {})).status).toBe(400); // more than one domain to choose from
    expect((await lead(admin, { domain_id: visas.domain.id, assigned_to: software.rep.id })).status).toBe(400);

    // One person, with a lead of their own in each domain.
    const first = (await lead(visas.rep, {})).body.data;
    expect(first.domain_id).toBe(visas.domain.id);
    expect((await send('GET', `/customers/${first.customer_id}`, software.rep)).status).toBe(404);
    const second = (await lead(software.rep, {})).body.data;
    expect(second).toMatchObject({ domain_id: software.domain.id, customer_id: first.customer_id });
    expect((await send('GET', `/customers/${first.customer_id}`, software.rep)).status).toBe(200);
    expect((await send('DELETE', `/customers/${first.customer_id}`, visas.rep)).status).toBeGreaterThanOrEqual(400);

    const item = { service_id: software.records.services.id, unit_price: 5 };
    const sale = { lead_id: second.id, customer_id: second.customer_id, items: [item] };
    const foreign = { ...sale, items: [{ ...item, service_id: visas.records.services.id }] };
    expect((await send('POST', '/orders', software.rep, foreign)).status).toBe(400);
    expect((await send('POST', '/orders', visas.rep, sale)).status).toBe(400);
    expect((await send('POST', '/orders', admin, { ...sale, domain_id: visas.domain.id })).status).toBe(400);
    expect((await send('POST', '/orders', software.rep, sale)).body.domain_id).toBe(software.domain.id);
    expect((await send('PATCH', `/leads/${second.id}`, admin, { domain_id: visas.domain.id })).status).toBe(400);
  });

  it('sends invoices from mailboxes of the user, or from the one that an administrator picked', async () => {
    const order = `/orders/${software.records.orders.id}`;
    const [own, foreign] = [software, visas].map(({ records }) => records['email-mailboxes'].id);
    const offered = async (user: User) => {
      const { body } = await send('GET', `${order}/invoice-senders`, user);
      return { ids: body.mailboxes.map(({ id }: { id: string }) => id).sort(), usual: body.default_id };
    };
    expect(await offered(software.rep)).toEqual({ ids: [own], usual: null });
    expect(await offered(admin)).toEqual({ ids: [own, foreign].sort(), usual: null });
    expect((await send('POST', `${order}/send-invoice-email`, software.rep, { recipientEmail: 'a@example.com', mailbox_id: foreign })).status).toBe(400);
    expect((await send('GET', `${order}/invoice-senders`, visas.rep)).status).toBe(404);

    const invoice = `/domains/${software.domain.id}/invoice`;
    expect((await send('PUT', invoice, software.rep, { invoice_mailbox_id: foreign })).status).toBe(403);
    expect((await send('PUT', invoice, admin, { invoice_mailbox_id: visas.domain.id })).status).toBe(400);
    expect((await send('PUT', invoice, admin, { invoice_email: 'wrong' })).status).toBe(400);
    expect((await send('PUT', invoice, admin, { invoice_mailbox_id: foreign, invoice_name: 'Own', invoice_email: '' })).body)
      .toMatchObject({ invoice_mailbox_id: foreign, invoice_name: 'Own', invoice_email: null });
    expect(await offered(software.rep)).toEqual({ ids: [own, foreign].sort(), usual: foreign });
    await send('PUT', invoice, admin, { invoice_mailbox_id: null });
  });

  it('opens an uploaded payment proof only to those who may see its order', async () => {
    const form = new FormData();
    form.append('file', new Blob(['proof']), 'proof.png');
    const headers = { authorization: `Bearer ${new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: admin.id, tenantId })}` };
    const uploaded = await fetch(`${api.url}/orders/upload-proof`, { method: 'POST', headers, body: form });
    const { url: proofUrl, stored_name } = await uploaded.json();
    const order = `/orders/${software.records.orders.id}`;
    expect((await send('PATCH', order, admin, { payment_proof_url: proofUrl })).status).toBe(200);
    expect((await send('GET', `/orders/proof/${stored_name}`, software.rep)).status).toBe(200);
    expect((await send('GET', `/orders/proof/${stored_name}`, visas.rep)).status).toBe(404);
  });

  it('sends live messages and reminders only to those who may open them, until access is taken away', async () => {
    const people = { admin, rep: software.rep, stranger: visas.rep, both, nobody };
    const heard: Record<string, string[]> = {};
    const connections: Record<string, Socket> = {};
    const told: string[] = [];
    for (const [name, user] of Object.entries(people)) {
      const socket = (connections[name] = await connect(user));
      heard[name] = [];
      socket.on('access_changed', () => told.push(name));
      socket.on('new_message', (message) => heard[name].push(message.content));
      socket.on('conversation_updated', (conversation) => heard[name].push(conversation.last_message));
      socket.on('lead_reminder', (reminder) => heard[name].push(`reminder ${reminder.lead_id}`));
    }
    /** An event after the others on every connection, so that a missing one is proven and not timed. */
    const settle = async () => {
      const marks = Object.values(connections).filter((socket) => socket.connected)
        .map((socket) => new Promise((resolve) => socket.once('mark', resolve)));
      api.app.get(InboxGateway).server.emit('mark');
      await Promise.all(marks);
      const result = structuredClone(heard);
      Object.values(heard).forEach((list) => list.splice(0));
      return result;
    };
    /** The engine is another program, so its messages take a moment to come through the database. */
    const deliver = async (text: string) => {
      await incoming(software, '+13136660001', text);
      await vi.waitFor(() => expect(heard.admin).toHaveLength(2), { timeout: 5_000 });
    };

    await deliver('hello');
    expect(await settle()).toEqual({
      admin: ['hello', 'hello'], rep: ['hello', 'hello'], stranger: [], both: ['hello', 'hello'], nobody: [],
    });

    await api.database.repository(Lead).update(
      { id: software.records.leads.id, tenant_id: tenantId }, { follow_up_at: new Date(1), reminder_sent_at: null },
    );
    await api.app.get(LeadsService).checkAndSyncLeadReminders(tenantId);
    const reminder = [`reminder ${software.records.leads.id}`];
    expect(await settle()).toEqual({ admin: reminder, rep: reminder, stranger: [], both: [], nobody: [] });

    // While connected: one loses the number, the other the whole domain, and a third gains it.
    const change = (method: string, user: User, body?: object) =>
      send(method, `/domains/${software.domain.id}/members/${user.id}`, admin, body);
    expect((await change('PUT', both, { account_ids: [] })).status).toBe(200);
    expect((await change('DELETE', software.rep)).status).toBe(200);
    expect((await change('PUT', nobody, { account_ids: [software.records.accounts.id] })).status).toBe(200);
    const gateway = api.app.get(InboxGateway);
    await vi.waitFor(() => {
      const socketOf = (user: User) => [...gateway.server.sockets.values()].find(({ data }) => data.user.id === user.id)!;
      expect(socketOf(nobody).rooms.size).toBe(3);
      expect(socketOf(software.rep).rooms.size).toBe(2);
    });
    await deliver('again');
    expect(await settle()).toEqual({ admin: ['again', 'again'], rep: [], stranger: [], both: [], nobody: ['again', 'again'] });
    expect([...told].sort()).toEqual(['both', 'nobody', 'rep']);
    expect(await seenBy(software.rep)).toEqual({ VISAMARK: [], SOFTMARK: [] });
    expect((await send('GET', `/leads/${software.records.leads.id}`, software.rep)).status).toBe(404);

    await send('PATCH', `/users/${nobody.id}/status`, admin, { is_active: false });
    await vi.waitFor(() => expect(connections.nobody.connected).toBe(false));
  }, 60_000);

  it('signs a reply with the employee of the session', async () => {
    const { conversations, accounts } = visas.records;
    const connection = WhatsAppConnection.CONNECTED;
    await api.database.repository(WhatsappAccount).update({ id: accounts.id, tenant_id: tenantId }, { connection });
    const path = `/inbox/conversations/${conversations.id}/messages`;
    expect((await send('POST', path, visas.rep, { content: 'signed reply' })).status).toBe(201);
    const { data } = (await send('GET', path, admin)).body;
    expect(data.find(({ content }: Message) => content === 'signed reply')).toMatchObject({
      sent_by: visas.rep.id, sent_by_name: visas.rep.name,
    });
  });

  it('lets employees be responsible for a conversation without hiding it from others', async () => {
    const { id } = visas.records.conversations;
    const path = `/inbox/conversations/${id}`;
    const assign = async (user: User, user_id: string | null) =>
      (await send('POST', `${path}/assign`, user, { user_id })).status;
    const choices = async (user: User) => {
      const { can_change, users } = (await send('GET', `${path}/assignees`, user)).body;
      return can_change && users.map((choice: User) => choice.id).toSorted();
    };
    const seenAssignee = async (user: User) =>
      (await send('GET', '/inbox/conversations', user)).body.data.find((item: Conversation) => item.id === id)?.assignee;

    expect(await choices(visas.rep)).toEqual([visas.rep.id]);
    expect(await choices(colleague)).toEqual([colleague.id]);
    // "both" works in the domain, but not with its number.
    const all = await choices(admin);
    expect(all).toEqual(expect.arrayContaining([admin.id, visas.rep.id, colleague.id]));
    expect(all).not.toEqual(expect.arrayContaining([both.id]));
    expect(all).not.toEqual(expect.arrayContaining([software.rep.id]));

    expect(await assign(both, both.id)).toBe(404);
    expect(await assign(admin, both.id)).toBe(400);
    expect(await assign(visas.rep, colleague.id)).toBe(400);
    expect((await send('POST', `${path}/assign`, admin, {})).status).toBe(400);

    const socket = await connect(visas.rep);
    const update = new Promise<Conversation>((resolve) => socket.once('conversation_updated', resolve));
    expect(await assign(admin, colleague.id)).toBe(201);
    expect(await update).toMatchObject({ id, assigned_to: colleague.id, assignee: { id: colleague.id, name: 'colleague' } });
    // Still shown to the others, who cannot take it away.
    expect(await seenAssignee(visas.rep)).toEqual({ id: colleague.id, name: 'colleague' });
    expect(await choices(visas.rep)).toBe(false);
    expect(await assign(visas.rep, visas.rep.id)).toBe(403);
    expect(await assign(visas.rep, null)).toBe(403);
    await vi.waitFor(async () => expect((await send('GET', '/notifications/my-notifications', colleague)).text).toContain(id));

    expect(await assign(colleague, null)).toBe(201);
    expect(await assign(visas.rep, visas.rep.id)).toBe(201);
    expect(await assign(visas.rep, null)).toBe(201);
    expect(await seenAssignee(admin)).toBeNull();
  });

  it('names the members of the caller\'s own domains only', async () => {
    const domains = (await send('GET', '/domains', visas.rep)).body;
    expect(domains.map(({ id }: { id: string }) => id)).toEqual([visas.domain.id]);
    expect(domains[0].member_ids).toContain(visas.rep.id);
    expect(domains[0].member_ids).not.toContain(software.rep.id);
  });

  it('keeps old conversations in their domain when a number moves', async () => {
    const account = visas.records.accounts;
    await incoming(visas, '+13137770001', 'before');
    expect((await send('PUT', `/whatsapp/accounts/${account.id}`, admin, { domain_id: software.domain.id })).status).toBe(200);
    await incoming(visas, '+13137770001', 'same talk');
    await incoming(visas, '+13137770002', 'new talk');
    const talks = async (user: User) =>
      (await send('GET', '/inbox/conversations', user)).body.data.map((item: { last_message: string }) => item.last_message);
    expect(await talks(visas.rep)).toEqual(expect.arrayContaining(['same talk']));
    expect(await talks(visas.rep)).not.toContain('new talk');
    const details = (await send('GET', `/domains/${visas.domain.id}`, admin)).body;
    expect(details.accounts).toEqual([expect.objectContaining({ id: account.id, moved: true })]);
    expect((await send('DELETE', `/whatsapp/accounts/${account.id}`, admin)).status).toBe(409);
  });

  it('opens one conversation when two first messages arrive together', async () => {
    await Promise.all(['a', 'b', 'c'].map((text) => incoming(software, '+13138880001', text)));
    const talks = await api.database.repository(Conversation).find({
      where: { tenant_id: tenantId, phone_number: '+13138880001' },
    });
    expect(talks).toHaveLength(1);
    expect(await api.database.repository(Message).count({ where: { tenant_id: tenantId, conversation_id: talks[0].id } })).toBe(3);
  });

  describe('managing domains', () => {
    it('lets only administrators manage them', async () => {
      const id = visas.domain.id;
      for (const user of [visas.rep, colleague, both])
        for (const [method, path] of [
          ['POST', '/domains'], ['GET', `/domains/${id}`], ['PATCH', `/domains/${id}`], ['DELETE', `/domains/${id}`],
          ['POST', `/domains/${id}/image`], ['POST', `/domains/${id}/services`], ['PUT', `/domains/${id}/members/${user.id}`],
          ['GET', `/domains/users/${user.id}`], ['PUT', `/domains/users/${user.id}`], ['DELETE', `/domains/${id}/members/${user.id}`],
        ])
          expect((await send(method, path, user, method === 'GET' ? undefined : {})).status).toBe(403);
    });

    it('creates, stops and deletes a domain with services', async () => {
      const { body: domain } = await send('POST', '/domains', admin, { name: ' التدريب ', color: '#112233' });
      expect(domain).toMatchObject({ name: 'التدريب', color: '#112233', is_active: true, image_url: null });
      expect((await send('POST', '/domains', admin, { name: 'التدريب' })).status).toBe(409);
      const path = `/domains/${domain.id}`;
      const service = { name: 'دورة', type: 'recurring', default_price: 12.5, currency: 'USD' };
      expect((await send('POST', `${path}/services`, admin, service)).status).toBe(400); // no duration
      const saved = (await send('POST', `${path}/services`, admin, { ...service, duration_months: 3 })).body;
      expect(saved).toMatchObject({ default_price: 12.5, duration_months: 3, domain_id: domain.id });
      expect((await send('POST', `${path}/services`, admin, { name: 'دورة' })).status).toBe(409);
      expect((await send('PATCH', `${path}/services/${saved.id}`, admin, { type: 'one_time' })).body.duration_months).toBeNull();
      const about = { description: 'x'.repeat(4000), link: 'https://example.com/a?b=1' };
      expect((await send('PATCH', `${path}/services/${saved.id}`, admin, about)).body).toMatchObject(about);
      for (const link of ['javascript:alert(1)', 'example.com', 'ftp://example.com'])
        expect((await send('PATCH', `${path}/services/${saved.id}`, admin, { link })).status).toBe(400);
      expect((await send('PATCH', `${path}/services/${saved.id}`, admin, { link: null })).body.link).toBeNull();
      expect((await send('PATCH', `/domains/${visas.domain.id}/services/${saved.id}`, admin, { name: 'x' })).status).toBe(404);

      await send('PATCH', path, admin, { is_active: false });
      const lead = { domain_id: domain.id, customer: { name: 'x', phone: '+13130009999' } };
      expect((await send('POST', '/leads', admin, lead)).status).toBe(400);
      expect((await send('DELETE', path, admin)).status).toBe(200);
      expect((await send('GET', path, admin)).status).toBe(404);
      expect((await send('DELETE', `/domains/${visas.domain.id}`, admin)).status).toBe(409);
      expect(await api.database.repository(Domain).count({ where: { tenant_id: tenantId } })).toBe(2);
    });

    it('sets all domains of a user at once, with numbers of those domains only', async () => {
      const user = await api.db.user(tenantId, {}, false);
      const set = (domains: object[]) => send('PUT', `/domains/users/${user.id}`, admin, { domains });
      const [a, b] = [visas.domain.id, software.domain.id];
      const own = software.records.accounts.id;
      expect((await set([{ domain_id: a, all_accounts: true }, { domain_id: b, account_ids: [own] }])).status).toBe(200);
      expect((await set([{ domain_id: b, account_ids: [visas.records.leads.id] }])).status).toBe(400);
      expect((await set([{ domain_id: b }, { domain_id: b }])).status).toBe(400);
      expect((await send('GET', `/domains/users/${user.id}`, admin)).body).toHaveLength(2); // failed changes left it alone
      expect((await set([{ domain_id: b, account_ids: [own] }])).body).toEqual([
        { domain_id: b, all_accounts: false, account_ids: [own] },
      ]);
    });

    it('stores real images only and serves them without a session', async () => {
      const { authorization } = { authorization: `Bearer ${new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: admin.id, tenantId })}` };
      const upload = (content: Uint8Array<ArrayBuffer>) => {
        const form = new FormData();
        form.append('file', new Blob([content], { type: 'image/png' }), 'logo.png');
        return fetch(`${api.url}/domains/${visas.domain.id}/image`, { method: 'POST', headers: { authorization }, body: form });
      };
      expect((await upload(new TextEncoder().encode('<svg onload=alert(1)>'))).status).toBe(400);
      const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
      const { image_url } = await (await upload(png)).json();
      const image = await fetch(api.url + image_url);
      expect([image.status, image.headers.get('content-type')]).toEqual([200, 'image/png']);
      const next = await (await upload(png)).json();
      expect((await fetch(api.url + image_url)).status).toBe(404); // replaced
      expect((await fetch(api.url + next.image_url)).status).toBe(200);
      expect((await fetch(`${api.url}/domains/images/..%2F..%2Fpackage.json`)).status).toBe(404);
    });
  });

  it('reads access from the database on every request', async () => {
    const user = await api.db.user(tenantId, {}, false);
    const session = () => api.app.get(SessionService).fromPayload({ sub: user.id, tenantId });
    expect((await session())!.grants).toEqual([]);
    await api.db.member(tenantId, visas.domain.id, user.id, []);
    expect((await session())!.grants).toEqual([{ domainId: visas.domain.id, accountIds: [] }]);
  });

  it('brings the earlier conversations of a moved number along when asked to', async () => {
    const { db } = api;
    const [from, to, third] = [await db.domain(tenantId), await db.domain(tenantId), await db.domain(tenantId)];
    const [old, current, limited, everywhere] = await Promise.all(
      ['old', 'current', 'limited', 'everywhere'].map((name) => db.user(tenantId, { name }, false)),
    );
    const account = await db.save(WhatsappAccount, { tenant_id: tenantId, domain_id: from.id, name: 'Line' });
    await db.member(tenantId, from.id, old.id);
    await db.member(tenantId, from.id, limited.id, [account.id]);
    await db.member(tenantId, to.id, current.id);
    for (const { id } of [from, to]) await db.member(tenantId, id, everywhere.id);
    const part = { ...visas, records: { ...visas.records, accounts: account } } as Part;
    for (const last of [1, 2, 3]) await incoming(part, `+1313999000${last}`, `talk ${last}`);

    const talks = api.database.repository(Conversation);
    const where = { tenant_id: tenantId, whatsapp_account_id: account.id };
    const all = await talks.find({ where, order: { phone_number: 'ASC' } });
    const lead = await db.lead(tenantId, all[0].customer_id, { domain_id: from.id, assigned_to: old.id });
    await talks.update({ id: all[0].id, tenant_id: tenantId }, { lead_id: lead.id });
    const path = `/inbox/accounts/${account.id}/move-conversations`;
    for (const [talk, user] of [[all[0], limited], [all[1], everywhere], [all[2], admin]] as const)
      expect((await send('POST', `/inbox/conversations/${talk.id}/assign`, admin, { user_id: user.id })).status).toBe(201);
    await vi.waitFor(async () => expect((await send('GET', '/notifications/my-notifications', limited)).text).toContain(all[0].id));
    // One stayed in a third domain.
    await talks.update({ id: all[2].id, tenant_id: tenantId }, { domain_id: third.id });

    const countOf = async (user: User) => (await send('GET', '/inbox/conversations', user)).body.total;
    expect((await send('POST', path, admin, {})).body).toEqual({ moved: 1 }); // the one in the third domain
    await talks.update({ id: all[2].id, tenant_id: tenantId }, { domain_id: third.id });
    expect((await send('PUT', `/whatsapp/accounts/${account.id}`, admin, { domain_id: to.id })).status).toBe(200);
    expect([await countOf(old), await countOf(limited), await countOf(current)]).toEqual([2, 2, 0]);
    const details = async (id: string) => (await send('GET', `/domains/${id}`, admin)).body;
    expect((await details(from.id)).accounts).toEqual([expect.objectContaining({ id: account.id, moved: true, conversations: 2 })]);

    for (const user of [old, current, everywhere]) expect((await send('POST', path, user, {})).status).toBe(403);
    expect((await send('POST', path, admin, { from_domain_id: 'x' })).status).toBe(400);
    expect((await send('POST', `/inbox/accounts/${to.id}/move-conversations`, admin, {})).status).toBe(404);
    expect((await send('POST', path, admin, { from_domain_id: to.id })).body).toEqual({ moved: 0 });
    const reload = async (user: User) => {
      const socket = await connect(user);
      return new Promise((resolve) => void socket.once('access_changed', () => resolve(true)));
    };
    const sockets = [reload(old), reload(current)];
    await vi.waitFor(async () => expect((await api.app.get(InboxGateway).server.fetchSockets()).length).toBeGreaterThanOrEqual(2));
    // The domain chosen in the top bar does not matter.
    expect((await send('POST', path, admin, { from_domain_id: from.id }, to.id)).body).toEqual({ moved: 2 });
    await Promise.all(sockets);

    expect([await countOf(old), await countOf(limited), await countOf(current), await countOf(everywhere)]).toEqual([0, 0, 2, 2]);
    const after = await talks.find({ where, order: { phone_number: 'ASC' } });
    expect(after.map((talk) => [talk.domain_id, talk.assigned_to, talk.lead_id])).toEqual([
      [to.id, null, null], [to.id, everywhere.id, null], [third.id, admin.id, null],
    ]);
    expect((await send('GET', '/customers', current)).text).toContain('+13139990001');
    expect((await send('GET', '/customers', old)).text).toContain('+13139990001');
    expect((await send('GET', `/leads/${lead.id}`, old)).status).toBe(200);
    expect((await send('GET', '/notifications/my-notifications', limited)).text).not.toContain(all[0].id);
    expect((await details(from.id)).accounts).toEqual([]);
    expect((await details(from.id)).members).toContainEqual(expect.objectContaining({ user_id: limited.id, account_ids: [] }));
    await vi.waitFor(async () =>
      expect((await send('POST', '/audit-logs/search', admin, { search: 'نقل محادثات الرقم (Line)' })).text).toContain(`وعددها 2`));

    // New messages of the same customer arrive in the new domain.
    await incoming(part, '+13139990001', 'again');
    expect((await send('GET', '/inbox/conversations', current)).text).toContain('again');
    expect((await send('POST', path, admin, {})).body).toEqual({ moved: 1 });
    expect(await countOf(current)).toBe(3);
  });
});
