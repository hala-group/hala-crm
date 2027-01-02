import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { fileStore } from '../../common/storage';
import { acrossDomains, InjectRepository, Repository } from '../../database';
import type { Domain } from '../domains/entities/domain.entity';
import { EmailMailbox, EmailMessage } from '../emails/entities/email.entities';
import { accessOf, mayUse, UnreadablePasswordError } from '../emails/mailbox-access';
import { mailErrorCode, MailTransport, NotSentError } from '../emails/mail-transport';
import type { Order } from '../orders/entities/order.entity';
import { amountDue, amountText, dateText, InvoiceData } from '../pdf/invoice';
import { PdfService } from '../pdf/pdf.service';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';

export interface InvoiceSenders {
  mailboxes: { id: string; from_address: string; from_name: string | null }[];
  /** The usual mailbox of the domain. Null when there is none, or when it is stopped. */
  default_id: string | null;
  /** Whether `SMTP_*` names a server, used when no mailbox is chosen. */
  has_server: boolean;
}

/** From which mailbox an invoice leaves, and what is kept about it. */
export interface InvoiceMailbox {
  id: string;
  order: Pick<Order, 'tenant_id' | 'domain_id' | 'customer_id'>;
  user_id: string | null;
  /** The same key never sends twice from a mailbox. */
  key: string;
}

const MAYBE_SENT = 'انقطع الاتصال قبل تأكيد الإرسال. قد تكون الفاتورة وصلت؛ راجع البريد المرسل قبل إعادة الإرسال.';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');

/** The short message that comes with an invoice. */
export function invoiceMessage(invoice: InvoiceData, note?: string): { subject: string; text: string; html: string } {
  const { seller, customer, number, currency, total } = invoice;
  const due = amountDue(invoice);
  const facts = [
    `رقم الفاتورة: ${number}`,
    `التاريخ: ${dateText(invoice.issued_at)}`,
    `الإجمالي: ${amountText(total, currency)}`,
    ...(due > 0 ? [`المتبقي: ${amountText(due, currency)}`] : []),
  ];
  const contact = [seller.phone, seller.email, seller.website].filter((value): value is string => Boolean(value));
  const paragraphs = [`مرحباً ${customer.name}،`, 'شكراً لتعاملك معنا. تجد فاتورتك مرفقة بهذه الرسالة.', ...(note?.trim() ? [note.trim()] : [])];
  return {
    subject: `فاتورة ${number} من ${seller.name}`,
    text: [...paragraphs, facts.join('\n'), [seller.name, ...contact].join('\n')].join('\n\n'),
    html: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><title>${escapeHtml(number)}</title></head>
<body style="margin:0;padding:24px 16px;background:#f8fafc;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#0f172a;line-height:1.8;text-align:right">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:28px">
    ${paragraphs.map((text) => `<p style="margin:0 0 14px">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`).join('\n    ')}
    <p style="margin:0 0 18px;padding:12px 16px;background:#f8fafc;border-radius:8px">${facts.map(escapeHtml).join('<br>')}</p>
    <div style="border-top:1px solid #e2e8f0;padding-top:14px;color:#475569;font-size:14px">
      <strong style="color:#002445">${escapeHtml(seller.name)}</strong>${contact.map((value) => `<br>${escapeHtml(value)}`).join('')}
    </div>
  </div>
</body>
</html>`,
  };
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: nodemailer.Transporter | null;

  constructor(
    private readonly config: ConfigService,
    private readonly pdf: PdfService,
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    @InjectRepository(EmailMessage) private readonly messages: Repository<EmailMessage>,
    private readonly transport: MailTransport,
  ) {
    const host = config.get<string>('SMTP_HOST');
    const port = Number(config.get<string>('SMTP_PORT') || 465);
    const user = config.get<string>('SMTP_USER');
    const pass = config.get<string>('SMTP_PASS');
    const secure = config.get<string>('SMTP_SECURE') === 'true' || port === 465;
    this.transporter = host && user && pass ? nodemailer.createTransport({ host, port, secure, auth: { user, pass } }) : null;
    if (!this.transporter) this.logger.warn('SMTP_HOST, SMTP_USER and SMTP_PASS are not set, so invoices leave only from connected mailboxes');
  }

  /** The mailboxes that the user may use, and the usual one of this domain wherever it belongs. Without a user: all. */
  async senders(tenant_id: string, { invoice_mailbox_id }: Domain, user?: Pick<SessionUser, 'role' | 'userId'>): Promise<InvoiceSenders> {
    const find = () => this.mailboxes.find({ where: { tenant_id, is_active: true }, order: { created_at: 'ASC' } });
    const isOpen = (mailbox: EmailMailbox) => !user || mayUse(mailbox, user);
    const own = (await (!user || user.role === UserRole.ADMIN ? acrossDomains(find) : find())).filter(isOpen);
    const chosen = invoice_mailbox_id
      ? await acrossDomains(() => this.mailboxes.findOne({ where: { id: invoice_mailbox_id, tenant_id, is_active: true } })) : null;
    const usual = chosen && isOpen(chosen) ? chosen : null;
    const offered = usual && !own.some(({ id }) => id === usual.id) ? [usual, ...own] : own;
    return {
      mailboxes: offered.map(({ id, from_address, from_name }) => ({ id, from_address, from_name })),
      default_id: usual?.id ?? null,
      has_server: Boolean(this.transporter),
    };
  }

  /**
   * Sends an invoice with its PDF, from a mailbox or else from the server in `SMTP_*`.
   * `simulated` means that there is neither and nothing was sent.
   */
  async sendInvoice(recipient: string, invoice: InvoiceData, note?: string, from?: InvoiceMailbox): Promise<{ simulated: boolean }> {
    if (from) {
      // Whoever may send from it was decided by `senders`.
      await acrossDomains(() => this.sendFromMailbox(from, recipient, invoice, note));
      return { simulated: false };
    }
    if (!this.transporter) return { simulated: true };
    const { subject, text, html } = invoiceMessage(invoice, note);
    const address = this.config.get<string>('SMTP_FROM') || this.config.get<string>('SMTP_USER')!;
    try {
      await this.transporter.sendMail({
        // A bare address is shown with the name of the company.
        from: address.includes('<') ? address : { name: invoice.seller.name, address },
        ...(invoice.seller.email ? { replyTo: invoice.seller.email } : {}),
        to: recipient,
        subject,
        text,
        html,
        attachments: [{ filename: `${invoice.number}.pdf`, content: await this.pdf.invoice(invoice), contentType: 'application/pdf' }],
      });
      return { simulated: false };
    } catch (error) {
      // The message of the error may name the recipient.
      this.logger.error(`Sending invoice ${invoice.number} failed (${(error as { code?: string }).code ?? 'unknown'})`);
      throw new ServiceUnavailableException('تعذر إرسال البريد الإلكتروني؛ يرجى المحاولة لاحقاً');
    }
  }

  private async sendFromMailbox({ id, order, user_id, key }: InvoiceMailbox, to: string, invoice: InvoiceData, note?: string): Promise<void> {
    const { tenant_id } = order;
    const mailbox = await this.mailboxes.findOne({ where: { id, tenant_id, is_active: true } });
    if (!mailbox) throw new NotFoundException('صندوق البريد غير متاح');
    const { subject, text, html } = invoiceMessage(invoice, note);
    const pdf = await this.pdf.invoice(invoice);
    const attachment = { name: `${invoice.number}.pdf`, mime: 'application/pdf', size: pdf.length, file: `emails/${randomUUID()}` };
    const date = new Date();
    await fileStore().write(attachment.file, pdf);
    let message: EmailMessage;
    try {
      // Kept first: if this program stops now, the engine marks the message as "nobody knows" after some minutes.
      message = await this.messages.save(this.messages.create({
        tenant_id, domain_id: order.domain_id, customer_id: order.customer_id, mailbox_id: id, key, direction: 'out', status: 'sending',
        sent_at: date, sending_at: date, from_address: mailbox.from_address, from_name: mailbox.from_name, to_addresses: [to], subject, text,
        attachments: [attachment], sent_by: user_id, reply_to_id: null,
      }));
    } catch (error) {
      await fileStore().remove(attachment.file);
      if ((error as { code?: unknown }).code !== 11000) throw error;
      const earlier = await this.messages.findOne({ where: { tenant_id, mailbox_id: id, key } });
      if (earlier?.status === 'sent') return;
      throw new ConflictException(earlier?.status === 'sending' ? 'الفاتورة قيد الإرسال الآن' : 'لم تُرسل هذه المحاولة؛ أغلق النافذة وحاول من جديد');
    }

    const finish = (changes: Partial<EmailMessage>) => this.messages.update({ id: message.id, tenant_id, status: 'sending' }, changes);
    try {
      const access = accessOf(mailbox, this.config);
      const composed = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' }).sendMail({
        from: { name: mailbox.from_name || invoice.seller.name, address: mailbox.from_address },
        to, subject, text, html, date,
        attachments: [{ filename: attachment.name, content: pdf, contentType: attachment.mime }],
      });
      const raw = composed.message as Buffer;
      await this.transport.send(access, { from: mailbox.from_address, to: [to], raw });
      await finish({ status: 'sent', message_id: composed.messageId });
      // The employee does not wait for this.
      void this.transport.saveSent(access, raw, date).catch(async (error) => {
        this.logger.warn(`Invoice e-mail ${message.id} was sent, but no copy was kept: ${mailErrorCode(error)}`);
        await this.messages.update({ id: message.id, tenant_id }, { error: 'copy_not_saved' });
      }).catch(() => undefined);
    } catch (error) {
      this.logger.warn(`Invoice e-mail ${message.id} was not sent: ${mailErrorCode(error)}`);
      if (!(error instanceof NotSentError || error instanceof UnreadablePasswordError)) {
        await finish({ status: 'unknown' });
        throw new ServiceUnavailableException(MAYBE_SENT);
      }
      const isRefused = error instanceof NotSentError && !error.temporary;
      await finish({ status: 'failed', error: isRefused ? 'rejected' : 'not_reachable' });
      throw new ServiceUnavailableException(isRefused
        ? 'رفض خادم البريد الرسالة. تأكد من عنوان المستلم.'
        : `تعذر الإرسال من ${mailbox.from_address}. راجع إعدادات الصندوق أو اختر صندوقاً آخر.`);
    }
  }
}
