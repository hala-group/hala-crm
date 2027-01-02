import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { imapServer, PlainMailTransport, smtpServer } from '../../../test/support/mail-servers';
import { fileStore } from '../../common/storage';
import { SecretBox } from '../../common/utils/secret-box.util';
import { Domain } from '../domains/entities/domain.entity';
import { EmailMailbox, EmailMessage } from '../emails/entities/email.entities';
import { NotSentError } from '../emails/mail-transport';
import type { InvoiceData } from '../pdf/invoice';
import type { PdfService } from '../pdf/pdf.service';
import { UserRole } from '../users/entities/user.entity';
import { MailService } from './mail.service';

const PASSWORD = 'secret of the test';
const key = randomBytes(32).toString('base64');

describe('invoices from a connected mailbox', () => {
  let db: TestDatabase;
  let imap: Awaited<ReturnType<typeof imapServer>>;
  let smtp: Awaited<ReturnType<typeof smtpServer>>;
  let tenant_id: string;
  let order: { tenant_id: string; domain_id: string; customer_id: string };
  let mailbox: EmailMailbox;
  let service: MailService;
  const transport = new PlainMailTransport();
  const invoice = {
    number: 'ORD-7', issued_at: new Date(), currency: 'USD', total: 50, paid: 0, customer: { name: 'لينا' }, seller: { name: 'حلا للسفر' },
  } as InvoiceData;

  beforeAll(async () => {
    process.env.UPLOAD_DIR = path.join(tmpdir(), 'hala-crm-tests');
    db = await openTestDatabase();
  });
  afterAll(() => db?.close());
  beforeEach(async () => {
    [imap, smtp] = await Promise.all([imapServer(PASSWORD), smtpServer(PASSWORD)]);
    service = new MailService(
      { get: (name: string) => (name === 'WHATSAPP_ENCRYPTION_KEY' ? key : undefined) } as unknown as ConfigService,
      { invoice: async () => Buffer.from('%PDF of the test') } as unknown as PdfService,
      db.repository(EmailMailbox), db.repository(EmailMessage), transport,
    );
    tenant_id = (await db.tenant()).id;
    const domain_id = (await db.mainDomain(tenant_id)).id;
    order = { tenant_id, domain_id, customer_id: (await db.customer(tenant_id)).id };
    mailbox = await box({ domain_id });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([imap.close(), smtp.close()]);
  });

  const box = (values: Partial<EmailMailbox>) => db.save(EmailMailbox, {
    tenant_id, imap_host: '127.0.0.1', imap_port: imap.port, smtp_host: '127.0.0.1', smtp_port: smtp.port, username: 'sales',
    password: new SecretBox(key).encrypt(PASSWORD), from_name: null, from_address: 'sales@hala.test', ...values,
  });
  const send = (id = 'one') =>
    service.sendInvoice('lina@customer.test', invoice, 'شكراً', { id: mailbox.id, order, user_id: null, key: `invoice:${id}` });
  const stored = () => db.repository(EmailMessage).find({ where: { tenant_id } });

  it('sends the PDF, keeps it with the e-mail of the customer, and sends the same one once', async () => {
    expect(await send()).toEqual({ simulated: false });
    await send();
    expect(smtp.state.messages).toHaveLength(1);
    const messages = await stored();
    expect(messages).toMatchObject([{
      status: 'sent', direction: 'out', customer_id: order.customer_id, to_addresses: ['lina@customer.test'], subject: 'فاتورة ORD-7 من حلا للسفر',
      attachments: [{ name: 'ORD-7.pdf', mime: 'application/pdf' }],
    }]);
    expect((await fileStore().read(messages[0].attachments[0].file))!.toString()).toBe('%PDF of the test');
    await send('two');
    expect(smtp.state.messages).toHaveLength(2);
  });

  it('says what happened when it was not sent, or when nobody knows', async () => {
    vi.spyOn(transport, 'send').mockRejectedValueOnce(new NotSentError(new Error('no'), true));
    await expect(send()).rejects.toThrow('تعذر الإرسال من sales@hala.test');
    vi.spyOn(transport, 'send').mockRejectedValueOnce(new NotSentError(new Error('no'), false));
    await expect(send('two')).rejects.toThrow('رفض خادم البريد الرسالة');
    vi.spyOn(transport, 'send').mockRejectedValueOnce(new Error('gone'));
    await expect(send('three')).rejects.toThrow('قد تكون الفاتورة وصلت');
    await expect(send('three')).rejects.toThrow('لم تُرسل هذه المحاولة');
    expect((await stored()).map(({ status, error }) => [status, error])).toEqual(
      expect.arrayContaining([['failed', 'not_reachable'], ['failed', 'rejected'], ['unknown', null]]));
  });

  it('offers a mailbox of chosen employees to them only, and always to invoices that leave by themselves', async () => {
    const [chosen, other] = [(await db.user(tenant_id)).id, (await db.user(tenant_id)).id];
    const usual = await box({ domain_id: mailbox.domain_id, from_address: 'private@hala.test', user_ids: [chosen] });
    const defaultFor = async (user?: { role: UserRole; userId: string }) => {
      const { mailboxes, default_id } = await service.senders(tenant_id, { invoice_mailbox_id: usual.id } as Domain, user);
      expect(mailboxes.some(({ id }) => id === usual.id)).toBe(default_id !== null);
      return default_id;
    };
    expect(await defaultFor({ role: UserRole.SALES_REP, userId: chosen })).toBe(usual.id);
    expect(await defaultFor({ role: UserRole.SALES_REP, userId: other })).toBeNull();
    expect(await defaultFor({ role: UserRole.ADMIN, userId: other })).toBe(usual.id);
    expect(await defaultFor()).toBe(usual.id);
  });

  it('offers the mailboxes that work, and the usual one of the domain first', async () => {
    const other = await db.save(Domain, { tenant_id, name: 'السفر' });
    const usual = await box({ domain_id: other.id, from_address: 'travel@hala.test' });
    const stopped = await box({ domain_id: other.id, from_address: 'old@hala.test', is_active: false });
    const senders = (invoice_mailbox_id: string | null) => service.senders(tenant_id, { invoice_mailbox_id } as Domain);
    expect(await senders(usual.id)).toMatchObject({ default_id: usual.id, has_server: false, mailboxes: [{ id: mailbox.id }, { id: usual.id }] });
    expect((await senders(null)).default_id).toBeNull();
    expect((await senders(stopped.id)).default_id).toBeNull();
    expect(Object.keys((await senders(null)).mailboxes[0])).toEqual(['id', 'from_address', 'from_name']);
  });
});
