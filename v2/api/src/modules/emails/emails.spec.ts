import { randomBytes, randomUUID } from 'node:crypto';
import { startTestApp } from '../../../test/support/app';
import { fileStore } from '../../common/storage';
import { SecretBox } from '../../common/utils/secret-box.util';
import { AuditLog } from '../audit-log/entities/audit-log.entity';
import { Customer } from '../customers/entities/customer.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { EmailMailbox, EmailMessage } from './entities/email.entities';

const settings = {
  imap_host: 'imap.hala.test', imap_port: 993, smtp_host: 'smtp.hala.test', smtp_port: 465, username: 'sales', password: 'first secret',
  from_address: 'Sales@hala.test',
};

/** With all suites running at once, the database can take longer than the usual second. */
const eventually = (check: () => unknown) => vi.waitFor(check, { timeout: 10_000 });

describe('e-mail', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let tenant_id: string;
  let domain_id: string;
  let admin: User;
  let supervisor: User;
  let rep: User;
  let mailbox: EmailMailbox;
  let count = 0;
  const key = randomBytes(32).toString('base64');

  beforeAll(async () => {
    process.env.WHATSAPP_ENCRYPTION_KEY = key;
    api = await startTestApp();
  });
  beforeEach(async () => {
    tenant_id = (await api.db.tenant()).id;
    domain_id = (await api.db.mainDomain(tenant_id)).id;
    admin = await api.db.user(tenant_id, { role: UserRole.ADMIN });
    supervisor = await api.db.user(tenant_id, { role: UserRole.SALES_SUPERVISOR });
    rep = await api.db.user(tenant_id, { role: UserRole.TECH_SUPPORT });
    mailbox = await api.db.save(EmailMailbox, { ...settings, tenant_id, domain_id, from_address: 'sales@hala.test' });
  });
  afterAll(async () => {
    delete process.env.WHATSAPP_ENCRYPTION_KEY;
    await api?.close();
  });

  const incoming = (from_address: string, values: Partial<EmailMessage> = {}) =>
    api.db.save(EmailMessage, {
      tenant_id, domain_id, mailbox_id: mailbox.id, key: `${++count}`, direction: 'in', status: 'received', from_address, subject: 'سؤال',
      text: 'نص', sent_at: new Date(count), ...values,
    });
  const customer = (values: Partial<Customer>) => api.db.customer(tenant_id, { domain_ids: [domain_id], ...values });
  const customerOf = (id: string) => api.database.repository(Customer).findOne({ where: { id, tenant_id } });

  describe('mailboxes', () => {
    const stored = async (id: string) => (await api.database.repository(EmailMailbox).findOne({ where: { id, tenant_id } }))!;

    it('keeps the password encrypted and never shows it', async () => {
      const made = await api.request('POST', '/email-mailboxes', admin, settings);
      expect(made.status).toBe(201);
      expect(made.body).toMatchObject({ from_address: 'sales@hala.test', domain_id, is_active: true, error: null });
      const { password } = await stored(made.body.id);
      expect(new SecretBox(key).decrypt(password)).toBe('first secret');
      const list = await api.request('GET', '/email-mailboxes', admin);
      expect(list.body).toHaveLength(2);
      const findLogs = () => api.database.repository(AuditLog).find({ where: { tenant_id, module: 'emails' } });
      await eventually(async () => expect(await findLogs()).toHaveLength(1));
      const logs = await findLogs();
      for (const text of [made.text, list.text, JSON.stringify(logs)]) {
        expect(text).not.toContain('first secret');
        expect(text).not.toContain(password);
        expect(text).not.toContain('password');
      }
      for (const user of [supervisor, rep]) expect((await api.request('GET', '/email-mailboxes', user)).status).toBe(403);
    });

    it('asks for the password again before it goes to another server, and starts there afresh', async () => {
      const { id } = (await api.request('POST', '/email-mailboxes', admin, settings)).body;
      const change = (body: object) => api.request('PUT', `/email-mailboxes/${id}`, admin, body);
      await api.database.repository(EmailMailbox).update({ id, tenant_id }, { activated_at: new Date(1), uid_validity: '7', last_uid: 40, error: 'login' });
      for (const body of [{ imap_host: 'evil.test' }, { smtp_host: 'evil.test' }, { smtp_port: 2525 }, { username: 'other' }])
        expect((await change(body)).status).toBe(400);
      expect((await change({ from_name: 'حلا', is_active: false })).body).toMatchObject({ from_name: 'حلا', is_active: false, error: null });
      expect(await stored(id)).toMatchObject({ last_uid: 40, revision: 1 });
      expect((await change({ smtp_host: 'smtp2.hala.test', password: 'second secret' })).status).toBe(200);
      expect(await stored(id)).toMatchObject({ last_uid: 40, uid_validity: '7' });
      expect((await change({ imap_host: 'imap2.hala.test', password: 'second secret' })).status).toBe(200);
      const moved = await stored(id);
      expect(moved).toMatchObject({ last_uid: 0, uid_validity: null, activated_at: null, revision: 3 });
      expect(new SecretBox(key).decrypt(moved.password)).toBe('second secret');
    });

    it('refuses wrong settings, a missing key, and deleting a mailbox with messages', async () => {
      const add = async (body: object) => (await api.request('POST', '/email-mailboxes', admin, { ...settings, ...body })).status;
      for (const body of [{ imap_host: 'https://imap.test' }, { imap_port: 0 }, { smtp_port: 70_000 }, { password: '' }, { from_address: 'x' }])
        expect(await add(body)).toBe(400);
      process.env.WHATSAPP_ENCRYPTION_KEY = 'short';
      try {
        expect(await add({})).toBe(503);
      } finally {
        process.env.WHATSAPP_ENCRYPTION_KEY = key;
      }
      expect(await api.database.repository(EmailMailbox).count({ where: { tenant_id } })).toBe(1);
      await incoming('a@customer.test');
      expect((await api.request('DELETE', `/email-mailboxes/${mailbox.id}`, admin)).status).toBe(409);
      const { id } = (await api.request('POST', '/email-mailboxes', admin, settings)).body;
      expect((await api.request('DELETE', `/email-mailboxes/${id}`, admin)).status).toBe(200);
    });
  });

  describe('linking', () => {
    const link = (message: EmailMessage, customer_id: string, user = supervisor) =>
      api.request('POST', `/emails/${message.id}/link`, user, { customer_id });

    it('offers customers with the address, and colleagues at the same company', async () => {
      const exact = [await customer({ email: 'info@firm.test' }), await customer({ email: null, other_emails: ['info@firm.test'] })];
      const colleague = await customer({ email: 'omar@firm.test' });
      await customer({ email: 'x@otherfirm.test' });
      await customer({ email: 'someone@gmail.com' });
      const elsewhere = await api.db.domain(tenant_id);
      await customer({ email: 'hidden@firm.test', domain_ids: [elsewhere.id] });
      await incoming('new@gmail.com');
      await incoming('info@firm.test');
      const { data, meta } = (await api.request('GET', '/emails/waiting', supervisor)).body;
      expect(meta.total).toBe(2);
      const ids = (list: { id: string }[]) => list.map(({ id }) => id).sort();
      expect(ids(data[0].exact)).toEqual(ids(exact));
      expect(ids(data[0].suggested)).toEqual([colleague.id]);
      expect(data[1]).toMatchObject({ from_address: 'new@gmail.com', exact: [], suggested: [] });
      expect((await api.request('GET', '/emails/waiting', rep)).status).toBe(403);
    });

    it('remembers the address and links what else came from it', async () => {
      const lina = await customer({ email: 'lina@customer.test' });
      const [first, second] = [await incoming('lina@work.test'), await incoming('lina@work.test')];
      expect((await link(first, lina.id, rep)).status).toBe(403);
      expect((await link(first, lina.id)).body).toEqual({ linked: 2 });
      expect((await customerOf(lina.id))!).toMatchObject({ email: 'lina@customer.test', other_emails: ['lina@work.test'] });
      expect((await link(second, lina.id)).status).toBe(404);
      const list = (await api.request('GET', '/emails', rep)).body;
      expect(list.data.map(({ customer_name }: { customer_name: string }) => customer_name)).toEqual([lina.name, lina.name]);
      expect((await api.request('GET', '/emails/waiting', supervisor)).body.data).toEqual([]);

      const omar = await customer({ email: null });
      await link(await incoming('omar@customer.test'), omar.id);
      expect((await customerOf(omar.id))!).toMatchObject({ email: 'omar@customer.test', other_emails: [] });
    });

    it('decides each e-mail by itself when several customers share the address', async () => {
      const [one] = [await customer({ email: 'shared@firm.test' }), await customer({ email: 'shared@firm.test' })];
      const [first] = [await incoming('shared@firm.test'), await incoming('shared@firm.test')];
      expect((await link(first, one.id)).body).toEqual({ linked: 1 });
      const elsewhere = await customer({ domain_ids: [(await api.db.domain(tenant_id)).id] });
      expect((await link(await incoming('x@firm.test'), elsewhere.id)).status).toBe(404);
    });
  });

  describe('replying', () => {
    const reply = (message: EmailMessage, body: object, user = rep) => api.request('POST', `/emails/${message.id}/reply`, user, body);

    it('answers the writer, once for each click', async () => {
      const lina = await customer({ email: 'lina@customer.test' });
      const message = await incoming('lina@customer.test', { customer_id: lina.id });
      const body = { client_id: randomUUID(), text: 'أهلاً' };
      const answers = await Promise.all([reply(message, body), reply(message, body)]);
      expect(answers.map(({ status }) => status)).toEqual([201, 201]);
      expect(answers[0].body.id).toBe(answers[1].body.id);
      expect(answers[0].body).toMatchObject({
        direction: 'out', status: 'queued', to_addresses: ['lina@customer.test'], from_address: 'sales@hala.test', subject: 'Re: سؤال',
        sender_name: rep.name, can_reply: false,
      });
      expect((await reply(message, { ...body, text: 'غيره' })).status).toBe(409);
      expect((await reply(message, { ...body, client_id: randomUUID(), text: ' ' })).status).toBe(400);
      expect((await reply(message, { ...body, to: 'x@evil.test' })).status).toBe(400);
      const thread = (await api.request('GET', `/emails/customers/${lina.id}`, rep)).body;
      expect(thread.customer).toMatchObject({ id: lina.id, email: 'lina@customer.test', other_emails: [] });
      expect(thread.data.map(({ direction }: { direction: string }) => direction)).toEqual(['in', 'out']);
      // Lists show what arrived.
      expect((await api.request('GET', '/emails', rep)).body.meta.total).toBe(1);
    });

    it('refuses to answer unlinked e-mail, replies, and from a stopped mailbox', async () => {
      const body = () => ({ client_id: randomUUID(), text: 'x' });
      expect((await reply(await incoming('a@customer.test'), body(), admin)).status).toBe(404);
      const lina = await customer({});
      expect((await reply(await incoming('a@customer.test', { customer_id: lina.id, direction: 'out' }), body())).status).toBe(400);
      const message = await incoming('a@customer.test', { customer_id: lina.id });
      await api.database.repository(EmailMailbox).update({ id: mailbox.id, tenant_id }, { is_active: false });
      expect((await reply(message, body())).status).toBe(409);
    });
  });

  describe('writing first', () => {
    const write = (customer_id: string, body: object, user = rep) => api.request('POST', `/emails/customers/${customer_id}`, user, {
      client_id: randomUUID(), mailbox_id: mailbox.id, to: 'lina@customer.test', subject: 'موعدك', text: 'أهلاً', ...body,
    });

    it('sends one message for each click and remembers a new address', async () => {
      const lina = await customer({ email: null });
      expect((await api.request('GET', `/emails/customers/${lina.id}`, rep)).body.senders).toEqual([
        { id: mailbox.id, from_address: 'sales@hala.test', domain_id },
      ]);
      const client_id = randomUUID();
      const answers = await Promise.all([write(lina.id, { client_id, to: 'Lina@Customer.test' }), write(lina.id, { client_id })]);
      expect(answers.map(({ status }) => status)).toEqual([201, 201]);
      expect(answers[0].body).toMatchObject({
        id: answers[1].body.id, direction: 'out', status: 'queued', subject: 'موعدك', to_addresses: ['lina@customer.test'], customer_id: lina.id,
      });
      expect((await write(lina.id, { client_id, subject: 'غيره' })).status).toBe(409);
      expect(await customerOf(lina.id)).toMatchObject({ email: 'lina@customer.test', other_emails: [] });
      expect((await write(lina.id, { to: 'lina@work.test' })).status).toBe(201);
      expect(await customerOf(lina.id)).toMatchObject({ email: 'lina@customer.test', other_emails: ['lina@work.test'] });
    });

    it('uses active mailboxes in a domain of the customer only', async () => {
      const lina = await customer({ email: null });
      const elsewhere = (await api.db.domain(tenant_id)).id;
      const other = await api.db.save(EmailMailbox, { ...settings, tenant_id, domain_id: elsewhere });
      expect((await write(lina.id, { mailbox_id: other.id }, admin)).status).toBe(404);
      expect((await write((await customer({ domain_ids: [elsewhere] })).id, {})).status).toBe(404);
      await api.database.repository(EmailMailbox).update({ id: mailbox.id, tenant_id }, { is_active: false });
      expect((await write(lina.id, {})).status).toBe(409);
      expect((await api.request('GET', `/emails/customers/${lina.id}`, admin)).body.senders).toEqual([]);
      // Nothing was sent, so nothing is remembered.
      expect((await customerOf(lina.id))!.email).toBeNull();
    });

    it('refuses incomplete messages', async () => {
      const { id } = await customer({});
      for (const wrong of [{ to: 'x' }, { to: 'a@b.test, c@d.test' }, { to: ['a@b.test'] }, { subject: ' ' }, { subject: 'a\nBcc: b' }, { text: '' }, { mailbox_id: 'x' }])
        expect((await write(id, wrong)).status).toBe(400);
    });
  });

  it('hands out files for saving only, and those of waiting e-mail to those who link it', async () => {
    await fileStore().write('emails/a', Buffer.from('<script>'));
    const attachments = [{ name: 'صورة "1".html', mime: 'text/html', size: 8, file: 'emails/a' }];
    const message = await incoming('a@customer.test', { attachments, source_file: 'emails/a' });
    expect((await api.request('GET', `/emails/${message.id}/attachments/0`, rep)).status).toBe(404);
    expect((await api.request('GET', `/emails/${message.id}/original`, rep)).status).toBe(404);
    expect((await api.request('GET', `/emails/${message.id}/attachments/1`, supervisor)).status).toBe(404);
    const response = await fetch(`${api.url}/emails/${message.id}/attachments/0`, { headers: api.authorization(supervisor) });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/octet-stream');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''%D8/);
    const list = await api.request('GET', '/emails/waiting', supervisor);
    expect(list.body.data[0].attachments).toEqual([{ name: 'صورة "1".html', mime: 'text/html', size: 8 }]);
    expect(list.text).not.toContain('emails/a');
  });

  it('stores further addresses of a customer in one form', async () => {
    const { id } = await customer({});
    const change = (other_emails: unknown) => api.request('PATCH', `/customers/${id}`, admin, { other_emails });
    expect((await change([' Lina@Work.test '])).body.data.other_emails).toEqual(['lina@work.test']);
    for (const wrong of [['x'], ['a@b.test', 'A@b.test'], Array.from({ length: 11 }, (_, index) => `a${index}@b.test`), 'a@b.test'])
      expect((await change(wrong)).status).toBe(400);
    expect((await api.request('POST', '/customers/search', admin, { query: 'lina@work' })).body.data).toMatchObject([{ id }]);
  });
});
