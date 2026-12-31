import * as ExcelJS from 'exceljs';
import { countryOfPhone, findCountry } from '../../common/utils/countries';
import type { Domain } from '../domains/entities/domain.entity';
import { cellText, servicesOfRow } from '../leads/leads-sheet';
import type { CreateOrderDto } from './dto/create-order.dto';

const columns = [
  { header: 'اسم العميل *', key: 'name', width: 22 },
  { header: 'رقم الهاتف *', key: 'phone', width: 20 },
  { header: 'المدينة', key: 'city', width: 16 },
  { header: 'الدولة', key: 'country', width: 14 },
  { header: 'الخدمات * (افصل بينها بفاصلة)', key: 'services', width: 36 },
  { header: 'سعر كل خدمة بالترتيب (افصل بينها بفاصلة منقوطة)', key: 'prices', width: 34 },
  { header: 'المبلغ المدفوع (اتركه فارغاً إن دُفع بالكامل)', key: 'paid', width: 30 },
  { header: 'طريقة الدفع', key: 'method', width: 18 },
  { header: 'تاريخ الطلب (YYYY-MM-DD)', key: 'starts', width: 24 },
  { header: 'تاريخ انتهاء الخدمة المتجددة (YYYY-MM-DD)', key: 'ends', width: 30 },
  { header: 'ملاحظات', key: 'notes', width: 30 },
];

/** An empty sheet for earlier orders, with an example and the services it accepts. */
export async function historicalTemplate(domains: Domain[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Hala CRM';
  const sheet = workbook.addWorksheet('طلبات سابقة', { views: [{ rightToLeft: true }] });
  sheet.columns = columns;
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF002445' } };
  header.alignment = { vertical: 'middle', horizontal: 'center' };
  header.height = 28;

  const active = domains.filter(({ is_active }) => is_active);
  const services = (active[0]?.services ?? []).slice(0, 2);
  sheet.addRow({
    name: 'أحمد سالم', phone: '+90 532 000 01 42', city: 'إسطنبول', country: 'تركيا',
    services: services.map(({ name }) => name).join('، '),
    prices: services.map(({ default_price }) => default_price ?? 1000).join('؛ '),
    method: 'تحويل بنكي', starts: '2026-01-15', notes: 'صف توضيحي؛ احذفه قبل الرفع',
  });

  const names = workbook.addWorksheet('الخدمات', { views: [{ rightToLeft: true }] });
  names.columns = [{ header: 'المجال', width: 28 }, { header: 'الخدمة', width: 40 }];
  names.getRow(1).font = { bold: true };
  for (const domain of active) for (const { name } of domain.services) names.addRow([domain.name, name]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function dateIn(row: ExcelJS.Row, column: number, label: string): Date | undefined {
  const { value } = row.getCell(column);
  if (value === null || value === undefined || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(cellText(row, column));
  if (Number.isNaN(date.getTime())) throw new Error(`${label} غير صالح`);
  return date;
}

function numberOf(text: string, label: string): number {
  const number = Number(text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660)).replace(/[,\s]/g, ''));
  if (!text.trim() || !Number.isFinite(number) || number < 0) throw new Error(`${label} غير صالح (${text})`);
  return Math.round(number * 100) / 100;
}

/** The order that a row describes. Throws with a message for the user when something is missing or unknown. */
export function orderOfRow(row: ExcelJS.Row, domain: Domain, currency: string): CreateOrderDto {
  const name = cellText(row, 1);
  const phone = cellText(row, 2);
  if (!phone) throw new Error('رقم الهاتف مطلوب');
  const countryText = cellText(row, 4);
  const country = countryText ? findCountry(countryText) : countryOfPhone(phone);
  if (countryText && !country) throw new Error(`الدولة "${countryText}" غير معروفة`);

  const services = servicesOfRow(domain, cellText(row, 5), true);
  if (services.length === 0) throw new Error('الخدمة مطلوبة');
  const priceText = cellText(row, 6);
  const prices = priceText
    ? (services.length === 1 ? [priceText] : priceText.split(/[;؛|\n]/)).map((text) => numberOf(text, 'السعر'))
    : services.map((service) => {
        if (service.default_price == null || service.currency !== currency) throw new Error(`سعر "${service.name}" مطلوب`);
        return service.default_price;
      });
  if (prices.length !== services.length) throw new Error('عدد الأسعار لا يطابق عدد الخدمات');

  const starts = dateIn(row, 9, 'تاريخ الطلب');
  const ends = dateIn(row, 10, 'تاريخ الانتهاء');
  const paid = cellText(row, 7);
  return {
    domain_id: domain.id,
    is_historical: true,
    customer: { name: name || undefined, phone, city: cellText(row, 3) || undefined, country: country?.code },
    items: services.map((service, index) => ({
      service_id: service.id,
      unit_price: prices[index],
      expires_at: ends?.toISOString(),
    })),
    paid_amount: paid ? numberOf(paid, 'المبلغ المدفوع') : undefined,
    payment_method: cellText(row, 8) || undefined,
    starts_at: starts?.toISOString(),
    notes: cellText(row, 11) || undefined,
  };
}
