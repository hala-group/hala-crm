import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PaginatedResult } from '../../common/dto/pagination.dto';
import { acrossDomains, Contains, In, InjectRepository, Not, Repository, Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { addToDomain } from '../customers/customer-domains';
import { Customer } from '../customers/entities/customer.entity';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { cleanAddress, customersWithEmail, MAX_OTHER_EMAILS } from './email-customers';
import { EmailListDto, EmailReplyDto, NewEmailDto } from './dto/email.dto';
import { EmailMailbox, EmailMessage } from './entities/email.entities';
import { mayUse } from './mailbox-access';

const LIST_TEXT = 2_000;
const MAX_THREAD = 300;
const MAX_SUGGESTIONS = 5;

/** Addresses at these say nothing about who belongs together. */
const PUBLIC_PROVIDERS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com',
  'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yandex.com', 'zoho.com',
]);

export const canLinkEmails = ({ role }: Pick<SessionUser, 'role'>): boolean => role === UserRole.ADMIN;

const messageView = ({ customer, sender, mailbox, attachments, ...message }: EmailMessage) => ({
  id: message.id,
  domain_id: message.domain_id,
  direction: message.direction,
  customer_id: message.customer_id,
  customer_name: customer?.name ?? null,
  from_address: message.from_address,
  from_name: message.from_name,
  to_addresses: message.to_addresses,
  subject: message.subject,
  text: message.text,
  sent_at: message.sent_at,
  status: message.status,
  error: message.error,
  sender_name: sender?.name ?? null,
  has_source: Boolean(message.source_file),
  attachments: attachments.map(({ name, mime, size }) => ({ name, mime, size })),
  can_reply: message.direction === 'in' && Boolean(mailbox?.is_active) && message.from_address.includes('@'),
});
export type EmailView = ReturnType<typeof messageView>;

const customerView = ({ id, name, phone, email, other_emails }: Customer) => ({ id, name, phone, email, other_emails: other_emails ?? [] });
export type EmailCustomer = ReturnType<typeof customerView>;

@Injectable()
export class EmailsService {
  constructor(
    @InjectRepository(EmailMessage) private readonly messages: Repository<EmailMessage>,
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    private readonly auditLog: AuditLogService,
  ) {}

  /** E-mail that arrived from known customers, the newest first. */
  async findLinked(tenant_id: string, query: EmailListDto, user: SessionUser): Promise<PaginatedResult<EmailView>> {
    return this.page({ ...(await this.visibleTo(tenant_id, user)), direction: 'in', customer_id: Not(null) }, query);
  }

  /** E-mail from addresses that belong to no customer, or to several. */
  async findWaiting(tenant_id: string, query: EmailListDto) {
    const { data, meta } = await this.page({ tenant_id, direction: 'in', customer_id: null }, query);
    const addresses = [...new Set(data.map(({ from_address }) => from_address))];
    const known = new Map(await Promise.all(addresses.map(async (address) =>
      [address, await this.suggestionsFor(tenant_id, address)] as const)));
    return { data: data.map((message) => ({ ...message, ...known.get(message.from_address)! })), meta };
  }

  /** The exchange with one customer through the mailboxes of the user, the oldest first. */
  async findThread(tenant_id: string, customer_id: string, user: SessionUser) {
    const customer = await this.findCustomer(tenant_id, customer_id);
    const messages = await this.messages.find({
      where: { ...(await this.visibleTo(tenant_id, user)), customer_id }, order: { sent_at: 'DESC' }, take: MAX_THREAD,
      relations: { mailbox: true, sender: true },
    });
    return { customer: customerView(customer), senders: await this.sendersFor(customer, user), data: messages.reverse().map(messageView) };
  }

  /** Says whose an e-mail is, and remembers the address for the next one. */
  async link(tenant_id: string, id: string, customerId: string, user: SessionUser): Promise<{ linked: number }> {
    const message = await this.messages.findOne({ where: { id, tenant_id, direction: 'in', customer_id: null } });
    if (!message) throw new NotFoundException('الرسالة غير موجودة أو تم ربطها بالفعل');
    const customer = await this.findCustomer(tenant_id, customerId);
    const address = message.from_address;
    await this.remember(customer, address);
    await addToDomain(this.customers, customer, message.domain_id);
    // Others from the same address wait for the same answer, unless several customers share it.
    const isOnlyOwner = address.includes('@') && (await customersWithEmail(this.customers, tenant_id, address)).length === 1;
    const same: Where<EmailMessage> = isOnlyOwner ? { from_address: address, domain_id: message.domain_id } : { id };
    const { affected } = await this.messages.update({ ...same, tenant_id, direction: 'in', customer_id: null }, { customer_id: customer.id });
    void this.auditLog.log(tenant_id, {
      user_id: user.userId, domain_id: message.domain_id, module: 'emails', action: AuditLogAction.UPDATE, entity_type: 'customer',
      entity_id: customer.id, entity_name: customer.name, description: `ربط بريد (${address}) بالعميل (${customer.name})`,
      new_values: { email_message_id: id, count: affected },
    });
    return { linked: affected };
  }

  /** Stores the reply; the engine sends it. The recipient is always the one who wrote the e-mail. */
  async reply(tenant_id: string, id: string, dto: EmailReplyDto, user: SessionUser): Promise<EmailView> {
    const original = await this.messages.findOne({ where: { ...(await this.visibleTo(tenant_id, user)), id }, relations: { mailbox: true } });
    if (!original?.customer_id) throw new NotFoundException('الرسالة غير موجودة');
    if (original.direction !== 'in' || !original.from_address.includes('@')) throw new BadRequestException('لا يمكن الرد على هذه الرسالة');
    return this.queue({
      mailbox: original.mailbox, key: `reply:${dto.client_id}`, text: dto.text, customer_id: original.customer_id, domain_id: original.domain_id,
      to: original.from_address, subject: /^re:/i.test(original.subject) ? original.subject : `Re: ${original.subject}`.trim(), reply_to_id: id,
    }, `الرد على بريد (${original.from_address})`, user);
  }

  /** Stores a new message to a customer; the engine sends it. */
  async write(tenant_id: string, customerId: string, dto: NewEmailDto, user: SessionUser): Promise<EmailView> {
    const customer = await this.findCustomer(tenant_id, customerId);
    const mailbox = await this.mailboxes.findOne({ where: { id: dto.mailbox_id, tenant_id } });
    if (!mailbox || !mayUse(mailbox, user) || !customer.domain_ids.includes(mailbox.domain_id)) throw new NotFoundException('صندوق البريد غير متاح لهذا العميل');
    const to = cleanAddress(dto.to);
    return this.queue({
      mailbox, key: `new:${dto.client_id}`, text: dto.text, customer_id: customer.id, domain_id: mailbox.domain_id, to, subject: dto.subject,
      reply_to_id: null,
    }, `إرسال بريد جديد (${to})`, user, () => this.remember(customer, to));
  }

  /** The same key never makes a second message. `prepare` runs once it is clear that this one is new and can be sent. */
  private async queue(
    { mailbox, key, to, ...message }: Pick<EmailMessage, 'mailbox' | 'key' | 'text' | 'customer_id' | 'domain_id' | 'subject' | 'reply_to_id'> & { to: string },
    description: string, user: SessionUser, prepare?: () => Promise<void>,
  ): Promise<EmailView> {
    const { tenant_id } = mailbox;
    const text = message.text.replace(/\r\n?/g, '\n');
    const again = async () => {
      const stored = await this.messages.findOne({ where: { tenant_id, mailbox_id: mailbox.id, key }, relations: { sender: true, mailbox: true } });
      if (stored && (stored.reply_to_id !== message.reply_to_id || stored.customer_id !== message.customer_id || stored.to_addresses[0] !== to
        || stored.subject !== message.subject || stored.text !== text || stored.sent_by !== user.userId))
        throw new ConflictException('معرّف الإرسال مستخدم لرسالة أخرى');
      return stored && messageView(stored);
    };
    const existing = await again();
    if (existing) return existing;
    if (!mailbox.is_active) throw new ConflictException('صندوق البريد متوقف، ولا يمكن الإرسال منه الآن');
    await prepare?.();
    try {
      const { id } = await this.messages.save(this.messages.create({
        ...message, tenant_id, mailbox_id: mailbox.id, key, text, direction: 'out', status: 'queued', sent_at: new Date(),
        from_address: mailbox.from_address, from_name: mailbox.from_name, to_addresses: [to], sent_by: user.userId,
      }));
      void this.auditLog.log(tenant_id, {
        user_id: user.userId, domain_id: message.domain_id, module: 'emails', action: AuditLogAction.EMAIL_SENT, entity_type: 'email_message',
        entity_id: id, entity_name: to, description,
      });
    } catch (error) {
      // The browser sent the same message twice at once.
      if ((error as { code?: unknown }).code !== 11000) throw error;
    }
    return (await again())!;
  }

  /** The file of an e-mail that the user may open: the original, or an attachment by its place in the list. */
  async findFile(tenant_id: string, id: string, index: number | null, user: SessionUser): Promise<{ file: string; name: string }> {
    const message = await this.messages.findOne({ where: { ...(await this.visibleTo(tenant_id, user)), id } });
    const isVisible = message && (message.customer_id || canLinkEmails(user));
    if (isVisible && index === null && message.source_file) return { file: message.source_file, name: `email-${id}.eml` };
    const attachment = isVisible && index !== null ? message.attachments[index] : undefined;
    if (!attachment) throw new NotFoundException('الملف غير موجود');
    return attachment;
  }

  /** E-mail of the mailboxes that the user may use. It can be in another domain than its mailbox, which may have moved. */
  private async visibleTo(tenant_id: string, user: SessionUser): Promise<Where<EmailMessage>> {
    const chosen = await acrossDomains(() => this.mailboxes.find({ where: { tenant_id, user_ids: Not(null) } }));
    const closed = chosen.filter((mailbox) => !mayUse(mailbox, user)).map(({ id }) => id);
    return { tenant_id, ...(closed.length ? { mailbox_id: Not(In(closed)) } : {}) };
  }

  private async page(where: Where<EmailMessage>, { page, pageSize }: EmailListDto): Promise<PaginatedResult<EmailView>> {
    const [messages, total] = await this.messages.findAndCount({
      where, order: { sent_at: 'DESC' }, skip: (page - 1) * pageSize, take: pageSize, relations: { customer: true, mailbox: true },
    });
    const data = messages.map((message) => messageView({ ...message, text: message.text.slice(0, LIST_TEXT) }));
    return { data, meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) } };
  }

  private async suggestionsFor(tenant_id: string, address: string): Promise<{ exact: EmailCustomer[]; suggested: EmailCustomer[] }> {
    // Only those that the user may see are offered.
    const owners = (await customersWithEmail(this.customers, tenant_id, address)).map(({ id }) => id);
    const exact = owners.length ? await this.customers.find({ where: { tenant_id, id: In(owners) } }) : [];
    const host = address.split('@')[1];
    if (!host || PUBLIC_PROVIDERS.has(host)) return { exact: exact.map(customerView), suggested: [] };
    const contains = Contains(`@${host}`);
    const colleagues = await this.customers.find({
      where: { tenant_id, id: Not(In(owners)), or: [{ email: contains }, { other_emails: contains }] } as never, take: 50,
    });
    const isThere = (email: string | null) => email?.trim().toLowerCase().endsWith(`@${host}`);
    const suggested = colleagues.filter(({ email, other_emails }) => [email, ...(other_emails ?? [])].some(isThere));
    return { exact: exact.map(customerView), suggested: suggested.slice(0, MAX_SUGGESTIONS).map(customerView) };
  }

  /** Mailboxes that a new message to the customer can leave from. */
  private async sendersFor({ tenant_id, domain_ids }: Customer, user: SessionUser) {
    const mailboxes = await this.mailboxes.find({ where: { tenant_id, is_active: true, domain_id: In(domain_ids) }, order: { created_at: 'ASC' } });
    return mailboxes.filter((mailbox) => mayUse(mailbox, user)).map(({ id, from_address, domain_id }) => ({ id, from_address, domain_id }));
  }

  private async remember(customer: Customer, address: string): Promise<void> {
    const others = customer.other_emails ?? [];
    if (!address.includes('@') || [customer.email?.trim().toLowerCase(), ...others].includes(address)) return;
    if (!customer.email) customer.email = address;
    else if (others.length >= MAX_OTHER_EMAILS)
      throw new BadRequestException(`للعميل ${MAX_OTHER_EMAILS} عناوين إضافية بالفعل؛ احذف واحداً منها أولاً`);
    else customer.other_emails = [...others, address];
    await this.customers.save(customer);
  }

  private async findCustomer(tenant_id: string, id: string): Promise<Customer> {
    const customer = await this.customers.findOne({ where: { id, tenant_id } });
    if (!customer) throw new NotFoundException('العميل غير موجود');
    return customer;
  }
}
