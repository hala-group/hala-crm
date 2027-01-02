import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { imapServer, PlainMailTransport, smtpServer } from '../../../test/support/mail-servers';
import { fileStore } from '../../common/storage';
import { SecretBox } from '../../common/utils/secret-box.util';
import { runAsSystem } from '../../database';
import { Customer } from '../../modules/customers/entities/customer.entity';
import { EmailMailbox, EmailMessage } from '../../modules/emails/entities/email.entities';
import type { LeaseService } from '../lease.service';
import { EmailRepliesService } from './email-replies.service';
import { EmailSyncService, MAX_EMAIL_BYTES } from './email-sync.service';
import { MailLoginError } from '../../modules/emails/mail-transport';

const PASSWORD = 'secret of the test';
const key = randomBytes(32).toString('base64');

const email = (from: string, subject: string, extra: { headers?: string[]; body?: string } = {}) =>
  [`From: ${from}`, 'To: Sales <sales@hala.test>', `Subject: ${subject}`, `Message-ID: <${subject}@customer.test>`, ...(extra.headers ?? []), '', extra.body ?? `Text of ${subject}`, ''].join('\r\n');

describe('e-mail of the engine', () => {
  let db: TestDatabase;
  let imap: Awaited<ReturnType<typeof imapServer>>;
  let smtp: Awaited<ReturnType<typeof smtpServer>>;
  let mailbox: EmailMailbox;
  let tenant_id: string;
  let sync: EmailSyncService;
  let replies: EmailRepliesService;
  const transport = new PlainMailTransport();

  const engine = (workerId: string, encryptionKey = key) => {
    const config = { get: () => encryptionKey } as unknown as ConfigService;
    const [mailboxes, messages, customers] = [db.repository(EmailMailbox), db.repository(EmailMessage), db.repository(Customer)];
    return {
      sync: new EmailSyncService(mailboxes, messages, customers, transport, { workerId } as LeaseService, config),
      replies: new EmailRepliesService(mailboxes, messages, transport, config),
    };
  };

  beforeAll(async () => {
    process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    [imap, smtp] = await Promise.all([imapServer(PASSWORD), smtpServer(PASSWORD)]);
    ({ sync, replies } = engine('first'));
    tenant_id = (await db.tenant()).id;
    mailbox = await db.save(EmailMailbox, {
      tenant_id, domain_id: (await db.mainDomain(tenant_id)).id, imap_host: '127.0.0.1', imap_port: imap.port, smtp_host: '127.0.0.1',
      smtp_port: smtp.port, username: 'sales', password: new SecretBox(key).encrypt(PASSWORD), from_name: 'حلا', from_address: 'sales@hala.test',
    });
  });
  afterEach(async () => {
    await Promise.all([imap.close(), smtp.close()]);
    await runAsSystem(async () => await Promise.all([
      db.repository(EmailMailbox).model.deleteMany({}), db.repository(EmailMessage).model.deleteMany({}),
    ]));
  });
  afterAll(() => db?.close());

  const box = () => db.repository(EmailMailbox).findOne({ where: { id: mailbox.id, tenant_id } });
  const changeBox = (values: Partial<EmailMailbox>) => db.repository(EmailMailbox).update({ id: mailbox.id, tenant_id }, values);
  const stored = () => db.repository(EmailMessage).find({ where: { tenant_id }, order: { sent_at: 'ASC', created_at: 'ASC' } });
  const arrive = (source: string, date = new Date(Date.now() + 5_000)) => {
    const [, day, month, year, time] = /, (\d+) (\w+) (\d+) ([\d:]+)/.exec(date.toUTCString())!;
    imap.state.inbox.push({ uid: (imap.state.inbox.at(-1)?.uid ?? 0) + 1, source, date: `${day}-${month}-${year} ${time} +0000` });
  };

  it('takes over what arrives after the mailbox was added, and says whose it is', async () => {
    const lina = await db.customer(tenant_id, { email: 'lina@customer.test', domain_ids: [] });
    const omar = await db.customer(tenant_id, { email: 'omar@customer.test', other_emails: ['omar@work.test'] });
    await db.customer(tenant_id, { email: 'both@customer.test' });
    await db.customer(tenant_id, { email: 'Both@customer.test' });
    arrive(email('old@customer.test', 'old'));
    await sync.sync();
    expect(await stored()).toEqual([]);
    expect(await box()).toMatchObject({ error: null, last_uid: 1, uid_validity: '7', lease_until: null });

    arrive(email('Lina <LINA@customer.test>', 'one', {
      headers: ['MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=X'],
      body: ['--X', 'Content-Type: text/html; charset=utf-8', '', '<p>Hello <b>there</b></p><script>bad()</script>', '--X',
        'Content-Type: application/pdf; name="../passport.pdf"', 'Content-Disposition: attachment; filename="../passport.pdf"',
        'Content-Transfer-Encoding: base64', '', Buffer.from('PDF').toString('base64'), '--X--'].join('\r\n'),
    }));
    arrive(email('omar@work.test', 'two'));
    arrive(email('both@customer.test', 'three'));
    arrive(email('stranger@customer.test', 'four'));
    await sync.sync();
    await sync.sync();
    const messages = await stored();
    expect(messages.map(({ subject, customer_id, status }) => [subject, customer_id, status])).toEqual([
      ['one', lina.id, 'received'], ['two', omar.id, 'received'], ['three', null, 'received'], ['four', null, 'received'],
    ]);
    const [first] = messages;
    expect(first).toMatchObject({
      from_address: 'lina@customer.test', from_name: 'Lina', to_addresses: ['sales@hala.test'], message_id: '<one@customer.test>',
      attachments: [{ name: '..passport.pdf', mime: 'application/pdf', size: 3 }],
    });
    expect(first.text).toContain('Hello there');
    expect(first.text).not.toContain('<');
    expect((await fileStore().read(first.attachments[0].file))?.toString()).toBe('PDF');
    expect((await fileStore().read(first.source_file!))?.toString()).toBe(imap.state.inbox[1].source);
    expect((await db.repository(Customer).findOne({ where: { id: lina.id, tenant_id } }))!.domain_ids).toEqual([mailbox.domain_id]);
    // The mailbox stays as it was: unread messages stay unread.
    expect(imap.state.commands).toContain('EXAMINE');
    expect(imap.state.commands.filter((name) => ['SELECT', 'STORE', 'UID STORE', 'EXPUNGE'].includes(name))).toEqual([]);
  });

  it('takes each e-mail over once, also after the server has numbered them anew or a step failed', async () => {
    await sync.sync();
    for (let index = 1; index <= 60; index++) arrive(email('a@customer.test', `m${index}`));
    const write = vi.spyOn(fileStore(), 'write').mockRejectedValueOnce(new Error('disk full'));
    await sync.sync();
    write.mockRestore();
    expect(await box()).toMatchObject({ error: 'connection', last_uid: 0, lease_until: null });
    await sync.sync();
    expect(await stored()).toHaveLength(60);
    expect(await box()).toMatchObject({ error: null, last_uid: 60 });
    imap.state.uidValidity = 8;
    arrive(email('a@customer.test', 'before'), new Date(Date.now() - 86_400_000));
    arrive(email('a@customer.test', 'after'));
    await sync.sync();
    const subjects = (await stored()).map(({ subject }) => subject);
    expect(subjects).toHaveLength(61);
    expect(subjects).toContain('after');
    expect(subjects).not.toContain('before');
  }, 30_000);

  it('takes over new e-mail of a server whose clock is behind', async () => {
    await sync.sync();
    arrive(email('a@customer.test', 'late clock'), new Date(Date.now() - 5 * 60_000));
    await sync.sync();
    expect((await stored()).map(({ subject }) => subject)).toEqual(['late clock']);
  });

  it('only announces an e-mail that is too large', async () => {
    await sync.sync();
    arrive(email('a@customer.test', 'huge'));
    const { readInbox } = transport;
    vi.spyOn(transport, 'readInbox').mockImplementationOnce((access, work) => readInbox.call(transport, access, (inbox) => work({
      ...inbox, list: async (from, to) => (await inbox.list(from, to)).map((item) => ({ ...item, size: MAX_EMAIL_BYTES + 1 })),
    })) as never);
    await sync.sync();
    expect(await stored()).toMatchObject([{ subject: 'huge', text: '', source_file: null, error: 'too_large', attachments: [] }]);
  });

  it('says why a mailbox cannot be read', async () => {
    const access = { ...mailbox, password: 'wrong' };
    await expect(transport.readInbox(access, async () => undefined)).rejects.toThrow(MailLoginError);
    await changeBox({ password: new SecretBox(key).encrypt('wrong') });
    await sync.sync();
    expect((await box())!.error).toBe('login');
    await changeBox({ imap_port: 1 });
    await sync.sync();
    expect((await box())!.error).toBe('connection');
    await engine('first', randomBytes(32).toString('base64')).sync.sync();
    expect((await box())!.error).toBe('password_unreadable');
  });

  it('lets one engine at a time read a mailbox, and stops when the settings change', async () => {
    await sync.sync();
    arrive(email('a@customer.test', 'one'));
    arrive(email('a@customer.test', 'two'));
    await changeBox({ lease_owner: 'other', lease_until: new Date(Date.now() + 60_000) });
    await sync.sync();
    expect(await stored()).toEqual([]);
    await changeBox({ lease_until: new Date(1) });
    const { write } = fileStore();
    vi.spyOn(fileStore(), 'write').mockImplementationOnce(async (file, bytes) => {
      await write.call(fileStore(), file, bytes);
      await changeBox({ revision: 1, lease_until: null });
    });
    await sync.sync();
    expect(await stored()).toHaveLength(1);
    expect(await box()).toMatchObject({ last_uid: 0, error: null });
    await sync.sync();
    expect(await stored()).toHaveLength(2);
  });

  describe('replies', () => {
    const queue = async (to: string, values: Partial<EmailMessage> = {}) => {
      const own = { tenant_id, domain_id: mailbox.domain_id, mailbox_id: mailbox.id };
      const original = await db.save(EmailMessage, {
        ...own, key: `in ${to}`, direction: 'in', status: 'received', from_address: to, sent_at: new Date(1), message_id: '<one@customer.test>',
      });
      return db.save(EmailMessage, {
        ...own, key: `out ${to}`, direction: 'out', status: 'queued', from_address: mailbox.from_address, to_addresses: [to],
        subject: 'Re: سؤال\r\nBcc: x@evil.test', text: 'أهلاً\nبك', sent_at: new Date(), reply_to_id: original.id, ...values,
      });
    };
    const read = async ({ id }: EmailMessage) => (await db.repository(EmailMessage).findOne({ where: { id, tenant_id } }))!;

    it('sends a reply once, as an answer, and keeps a copy in the mailbox', async () => {
      const reply = await queue('lina@customer.test');
      await Promise.all([replies.sendPending(), engine('second').replies.sendPending()]);
      await replies.sendPending();
      expect(smtp.state.messages).toHaveLength(1);
      const [{ from, to, source }] = smtp.state.messages;
      expect([from, to]).toEqual(['sales@hala.test', ['lina@customer.test']]);
      expect(source).toContain('In-Reply-To: <one@customer.test>');
      expect(source).not.toMatch(/^Bcc:/im);
      const sent = await read(reply);
      expect(sent).toMatchObject({ status: 'sent', error: null });
      expect(source).toContain(sent.message_id!);
      expect(imap.state.appended.map(({ folder }) => folder)).toEqual(['Sent Mail']);
      expect(imap.state.appended[0].source).toContain(sent.message_id!);
    });

    it('sends a new message that answers nothing', async () => {
      const message = await queue('new@customer.test', { reply_to_id: null, subject: 'موعدك' });
      await replies.sendPending();
      expect(await read(message)).toMatchObject({ status: 'sent', error: null });
      expect(smtp.state.messages).toHaveLength(1);
      expect(smtp.state.messages[0].source).not.toMatch(/^(In-Reply-To|References):/im);
    });

    it('tells refused, uncertain and postponed replies apart', async () => {
      const refused = await queue('nobody@customer.test');
      await replies.sendPending();
      expect(await read(refused)).toMatchObject({ status: 'failed', error: 'rejected' });

      smtp.state.dropsAfterData = true;
      const uncertain = await queue('a@customer.test');
      await replies.sendPending();
      expect((await read(uncertain)).status).toBe('unknown');
      smtp.state.dropsAfterData = false;

      const abandoned = await queue('b@customer.test', { status: 'sending', sending_at: new Date(Date.now() - 10 * 60_000) });
      await changeBox({ password: new SecretBox(key).encrypt('wrong') });
      const waiting = await queue('c@customer.test');
      const old = await queue('d@customer.test', { sent_at: new Date(Date.now() - 2 * 60 * 60_000) });
      await replies.sendPending();
      expect((await read(abandoned)).status).toBe('unknown');
      expect(await read(waiting)).toMatchObject({ status: 'queued', retry_at: expect.any(Date) });
      expect(await read(old)).toMatchObject({ status: 'failed', error: 'not_reachable' });
      expect(smtp.state.messages).toEqual([]);

      await changeBox({ password: new SecretBox(key).encrypt(PASSWORD) });
      await db.repository(EmailMessage).update({ id: waiting.id, tenant_id }, { retry_at: new Date(1) });
      vi.spyOn(transport, 'saveSent').mockRejectedValueOnce(new Error('no folder'));
      await replies.sendPending();
      expect(await read(waiting)).toMatchObject({ status: 'sent', error: 'copy_not_saved' });
      expect(smtp.state.messages.map(({ to }) => to)).toEqual([['c@customer.test']]);
    });
  });
});
