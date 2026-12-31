import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { countryName } from '../../common/utils/countries';
import { cleanText, hasArabic, visualOrder, wrap } from './bidi-text';
import { amountDue, amountText, dateText, InvoiceData, paymentState, periodText } from './invoice';

const NAVY = '#002445';
const TEXT = '#0f172a';
const MUTED = '#64748b';
const LINE = '#e2e8f0';
const MARGIN = 40;
const font = (script: 'arabic' | 'latin', bold: boolean) => `${script}-${bold ? 700 : 400}`;

interface TextOptions {
  x: number;
  y: number;
  width: number;
  size?: number;
  bold?: boolean;
  color?: string;
  align?: 'left' | 'right' | 'center';
}

/** A page that Arabic, Latin text and numbers can be mixed on. */
class Sheet {
  readonly doc = new PDFDocument({ size: 'A4', margin: MARGIN, info: { Producer: 'Hala CRM', Creator: 'Hala CRM' } });
  readonly right = this.doc.page.width - MARGIN;
  readonly bottom = this.doc.page.height - MARGIN;
  readonly width = this.right - MARGIN;

  constructor() {
    for (const script of ['arabic', 'latin'] as const)
      for (const weight of [400, 700])
        this.doc.registerFont(
          `${script}-${weight}`,
          require.resolve(`@fontsource/ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-${script}-${weight}-normal.woff`),
        );
  }

  private measure(line: string, size: number, bold: boolean, rightToLeft: boolean): number {
    return visualOrder(line, rightToLeft).reduce(
      (sum, { text, script }) => sum + this.doc.font(font(script, bold)).fontSize(size).widthOfString(text),
      0,
    );
  }

  /** Writes text and returns the height it took. */
  text(content: string, { x, y, width, size = 10, bold = false, color = TEXT, align = 'right' }: TextOptions): number {
    const text = cleanText(content);
    const rightToLeft = hasArabic(text);
    const height = size * 1.55;
    const lines = wrap(text, width, (line) => this.measure(line, size, bold, rightToLeft));
    lines.forEach((line, index) => {
      const free = width - this.measure(line, size, bold, rightToLeft);
      let left = x + (align === 'right' ? free : align === 'center' ? free / 2 : 0);
      for (const piece of visualOrder(line, rightToLeft)) {
        this.doc.font(font(piece.script, bold)).fontSize(size).fillColor(color);
        this.doc.text(piece.text, left, y + index * height, { lineBreak: false });
        left += this.doc.widthOfString(piece.text);
      }
    });
    return lines.length * height;
  }

  /** The height that `text` would take. */
  heightOf(content: string, width: number, size: number, bold = false): number {
    const text = cleanText(content);
    return wrap(text, width, (line) => this.measure(line, size, bold, hasArabic(text))).length * size * 1.55;
  }

  rule(y: number, color = LINE): void {
    this.doc.moveTo(MARGIN, y).lineTo(this.right, y).lineWidth(0.8).strokeColor(color).stroke();
  }

  finish(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      this.doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      this.doc.on('end', () => resolve(Buffer.concat(chunks)));
      this.doc.on('error', reject);
      this.doc.end();
    });
  }
}

@Injectable()
export class PdfService {
  async invoice(invoice: InvoiceData): Promise<Buffer> {
    const sheet = new Sheet();
    const { doc } = sheet;
    doc.info.Title = `Invoice ${invoice.number}`;
    doc.info.Author = invoice.seller.name;

    let y = this.heading(sheet, invoice);
    y = this.customer(sheet, invoice, y + 16);
    y = this.lines(sheet, invoice, y + 18);
    y = this.totals(sheet, invoice, y + 12);
    const { footer } = invoice.seller;
    if (footer) {
      const height = sheet.heightOf(footer, sheet.width, 9.5);
      if (y + 30 + height > sheet.bottom) {
        doc.addPage();
        y = MARGIN;
      }
      sheet.rule(y + 18);
      sheet.text(footer, { x: MARGIN, y: y + 28, width: sheet.width, size: 9.5, color: MUTED, align: 'center' });
    }
    return sheet.finish();
  }

  /** The seller on the right, the invoice itself on the left. */
  private heading(sheet: Sheet, { seller, number, issued_at, ...invoice }: InvoiceData): number {
    const { doc, right } = sheet;
    const logoSize = 64;
    let x = right;
    if (seller.logo) {
      x -= logoSize;
      doc.image(seller.logo, x, MARGIN, { fit: [logoSize, logoSize], align: 'right' });
      x -= 14;
    }
    const width = x - MARGIN - 190;
    const at = { x: x - width, width };
    let y = MARGIN;
    y += sheet.text(seller.name, { ...at, y, size: 15, bold: true, color: NAVY });
    for (const line of [seller.address, seller.phone, seller.email, seller.website, seller.tax_number && `الرقم الضريبي: ${seller.tax_number}`])
      if (line) y += sheet.text(line, { ...at, y, size: 9, color: MUTED });

    const left = { x: MARGIN, width: 180, align: 'left' as const };
    const state = paymentState({ seller, number, issued_at, ...invoice });
    let lineY = MARGIN;
    lineY += sheet.text('فاتورة', { ...left, y: lineY, size: 20, bold: true, color: NAVY });
    lineY += sheet.text(number, { ...left, y: lineY, size: 11, bold: true });
    lineY += sheet.text(`التاريخ: ${dateText(issued_at)}`, { ...left, y: lineY, size: 9.5, color: MUTED });
    lineY += sheet.text(state.text, { ...left, y: lineY, size: 11, bold: true, color: state.color });

    const end = Math.max(y, lineY, MARGIN + logoSize) + 10;
    sheet.rule(end, NAVY);
    return end;
  }

  private customer(sheet: Sheet, { customer }: InvoiceData, start: number): number {
    const at = { x: MARGIN, width: sheet.width };
    const place = [customer.address, customer.city, countryName(customer.country)].filter(Boolean).join('، ');
    let y = start;
    y += sheet.text('فاتورة إلى', { ...at, y, size: 9, color: MUTED });
    y += sheet.text(customer.name, { ...at, y, size: 12, bold: true });
    for (const line of [customer.phone, customer.email, place]) if (line) y += sheet.text(line, { ...at, y, size: 9.5 });
    return y;
  }

  private lines(sheet: Sheet, { items, extras, currency }: InvoiceData, start: number): number {
    const { doc } = sheet;
    const total = { x: MARGIN + 8, width: 110, align: 'left' as const };
    const price = { x: total.x + total.width, width: 110, align: 'left' as const };
    const quantity = { x: price.x + price.width, width: 50, align: 'center' as const };
    const name = { x: quantity.x + quantity.width, width: sheet.right - 8 - quantity.x - quantity.width };

    const header = (y: number): number => {
      doc.rect(MARGIN, y, sheet.width, 26).fill(NAVY);
      const style = { y: y + 5, size: 10, bold: true, color: '#ffffff' };
      sheet.text('الخدمة', { ...name, ...style });
      sheet.text('الكمية', { ...quantity, ...style });
      sheet.text('السعر', { ...price, ...style });
      sheet.text('الإجمالي', { ...total, ...style });
      return y + 26;
    };
    let y = header(start);
    const row = (title: string, detail: string, cells: [string, string, string]) => {
      const height = sheet.heightOf(title, name.width, 10.5, true) + (detail ? 14 : 0) + 14;
      if (y + height > sheet.bottom) {
        doc.addPage();
        y = header(MARGIN);
      }
      const top = y + 7;
      const used = sheet.text(title, { ...name, y: top, size: 10.5, bold: true });
      if (detail) sheet.text(detail, { ...name, y: top + used, size: 8.5, color: MUTED });
      sheet.text(cells[0], { ...quantity, y: top });
      sheet.text(cells[1], { ...price, y: top });
      sheet.text(cells[2], { ...total, y: top, bold: true });
      y += height;
      sheet.rule(y);
    };
    for (const item of items) {
      const detail = [
        item.duration_months && `المدة: ${periodText(item.duration_months)}`,
        item.expires_at && `حتى ${dateText(item.expires_at)}`,
      ].filter(Boolean).join(' · ');
      row(item.name, detail, [String(item.quantity), amountText(item.unit_price, currency), amountText(item.total, currency)]);
    }
    for (const { title, amount } of extras) row(title, '', ['1', amountText(amount, currency), amountText(amount, currency)]);
    return y;
  }

  private totals(sheet: Sheet, invoice: InvoiceData, start: number): number {
    const { currency, extras, subtotal, total, paid, payment_method } = invoice;
    const due = amountDue(invoice);
    const rows: Array<[label: string, value: string, bold: boolean]> = [
      ...(extras.length ? [['الخدمات', amountText(subtotal, currency), false] as [string, string, boolean]] : []),
      ['الإجمالي', amountText(total, currency), true],
      ['المدفوع', amountText(paid, currency), false],
      ['المتبقي', amountText(due, currency), true],
    ];
    let y = start;
    if (y + rows.length * 20 > sheet.bottom) {
      sheet.doc.addPage();
      y = MARGIN;
    }
    if (payment_method && paid > 0)
      sheet.text(`طريقة الدفع: ${payment_method}`, { x: sheet.right - 240, y, width: 232, size: 9.5, color: MUTED });
    for (const [label, value, bold] of rows) {
      const color = label === 'المتبقي' && due > 0 && !invoice.cancelled ? '#b91c1c' : TEXT;
      sheet.text(value, { x: MARGIN + 8, y, width: 130, size: 10.5, bold, color, align: 'left' });
      sheet.text(label, { x: MARGIN + 138, y, width: 90, size: 10.5, bold, color });
      y += 20;
    }
    return y;
  }
}
