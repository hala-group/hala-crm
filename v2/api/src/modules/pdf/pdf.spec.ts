import { ConfigService } from '@nestjs/config';
import { invoiceMessage, MailService } from '../mail/mail.service';
import { visualOrder, wrap } from './bidi-text';
import { InvoiceData, paymentState } from './invoice';
import { PdfService } from './pdf.service';

const invoice = (values: Partial<InvoiceData> = {}): InvoiceData => ({
  seller: { name: 'هلا', address: null, phone: '+20 100 000 0000', email: null, website: null, tax_number: null, footer: null, logo: null },
  customer: { name: 'أحمد <b>', phone: '+201001234567', email: null, address: null, city: 'القاهرة', country: 'EG' },
  number: 'ORD-1', issued_at: new Date('2026-12-29'), cancelled: false, currency: 'EGP',
  items: [{ name: 'تصميم موقع', duration_months: null, expires_at: null, quantity: 1, unit_price: 1500, total: 1500 }],
  extras: [], subtotal: 1500, total: 1500, paid: 1000, payment_method: 'نقدي', ...values,
});

describe('text on invoices', () => {
  const read = (line: string) => visualOrder(line, true).map(({ text }) => text).join('');

  it('runs from right to left, with numbers and Latin text in their own direction', () => {
    expect(read('هلا سوفت')).toBe('سوفت هلا');
    expect(read('هاتف: +20 100 234')).toBe('+20 100 234 :هاتف');
    expect(read('خدمة (Web Site) جديدة')).toBe('جديدة (Web Site) خدمة');
    expect(visualOrder('Hala 2026', false)).toEqual([{ text: 'Hala 2026', script: 'latin' }]);
  });

  it('breaks long lines and long words', () => {
    const lines = wrap('aa bb cc\nabcdefgh', 5, (line) => line.length);
    expect(lines).toEqual(['aa bb', 'cc', 'abcde', 'fgh']);
  });
});

describe('invoice', () => {
  it('says how much is paid', () => {
    const state = (values: Partial<InvoiceData>) => paymentState(invoice(values)).text;
    expect([state({}), state({ paid: 0 }), state({ paid: 1500 }), state({ cancelled: true })]).toEqual([
      'مدفوعة جزئياً', 'غير مدفوعة', 'مدفوعة بالكامل', 'ملغاة',
    ]);
  });

  it('becomes a PDF of as many pages as its items need', async () => {
    const pages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g)!.length;
    const pdf = new PdfService();
    const one = await pdf.invoice(invoice());
    expect(one.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pages(one)).toBe(1);
    const [item] = invoice().items;
    expect(pages(await pdf.invoice(invoice({ items: Array.from({ length: 30 }, () => item) })))).toBe(2);
  });

  it('comes with a message in the name of the company, with the customer’s text made safe', () => {
    const { subject, text, html } = invoiceMessage(invoice(), 'ملاحظة');
    expect(subject).toBe('فاتورة ORD-1 من هلا');
    expect(text).toContain('المتبقي: 500.00 EGP');
    expect(html).toContain('أحمد &lt;b&gt;');
    expect(html).toContain('ملاحظة');
  });

  it('is not said to be sent when no mail server is set up', async () => {
    const mail = new MailService(new ConfigService({}), new PdfService(), null as never, null as never, null as never);
    expect(await mail.sendInvoice('a@example.test', invoice())).toEqual({ simulated: true });
  });
});
