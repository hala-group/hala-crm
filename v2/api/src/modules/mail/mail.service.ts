import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { amountDue, amountText, dateText, InvoiceData } from '../pdf/invoice';
import { PdfService } from '../pdf/pdf.service';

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
  ) {
    const host = config.get<string>('SMTP_HOST');
    const port = Number(config.get<string>('SMTP_PORT') || 465);
    const user = config.get<string>('SMTP_USER');
    const pass = config.get<string>('SMTP_PASS');
    const secure = config.get<string>('SMTP_SECURE') === 'true' || port === 465;
    this.transporter = host && user && pass ? nodemailer.createTransport({ host, port, secure, auth: { user, pass } }) : null;
    if (!this.transporter) this.logger.warn('SMTP_HOST, SMTP_USER and SMTP_PASS are not set, so invoices are not sent by e-mail');
  }

  /** Sends an invoice with its PDF. `simulated` means that no mail server is set up and nothing was sent. */
  async sendInvoice(recipient: string, invoice: InvoiceData, note?: string): Promise<{ simulated: boolean }> {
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
}
