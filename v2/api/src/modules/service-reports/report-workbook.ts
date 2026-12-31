import * as ExcelJS from 'exceljs';
import { InterestStatus } from '../leads/entities/lead-interest.entity';
import { LeadStage } from '../leads/entities/lead.entity';
import { OrderStatus } from '../orders/entities/order.entity';
import { ReportMetric } from './dto/service-report.dto';
import type { ReportRecord, ServiceFigures, ServiceReport } from './service-reports.service';

type Cell = string | number | Date | null;

const stageLabels: Record<LeadStage, string> = {
  [LeadStage.NEW]: 'جديد',
  [LeadStage.INTERESTED]: 'مهتم',
  [LeadStage.NEGOTIATION]: 'تفاوض',
  [LeadStage.CONVERTED]: 'تم التحويل',
  [LeadStage.CLOSED]: 'مغلق',
};
const orderLabels: Record<OrderStatus, string> = {
  [OrderStatus.NEW]: 'جديد',
  [OrderStatus.IN_PROGRESS]: 'قيد التنفيذ',
  [OrderStatus.COMPLETED]: 'مكتمل',
  [OrderStatus.CANCELLED]: 'ملغي',
};
const interestLabels: Record<InterestStatus, string> = {
  [InterestStatus.INTERESTED]: 'مهتم',
  [InterestStatus.NOT_INTERESTED]: 'غير مهتم',
  [InterestStatus.ORDERED]: 'طلب',
};

const sheetNames: Record<ReportMetric, string> = {
  [ReportMetric.LEADS]: 'العملاء المحتملون',
  [ReportMetric.ORDERED]: 'من طلبوا الخدمة',
  [ReportMetric.ORDERS]: 'الطلبات',
  [ReportMetric.WITHOUT_SERVICE]: 'بدون خدمة',
};

function addSheet(workbook: ExcelJS.Workbook, name: string, columns: [string, number][], rows: Cell[][]): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  sheet.columns = columns.map(([header, width]) => ({ header, width }));
  sheet.addRows(rows);
  const head = sheet.getRow(1);
  head.height = 24;
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00264D' } };
    cell.alignment = { vertical: 'middle' };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return sheet;
}

function addSummary(workbook: ExcelJS.Workbook, { currency, services, total, withoutService }: ServiceReport): void {
  const cells = ({ leads, stages, ordered, conversionRate, orders, sales }: ServiceFigures): Cell[] =>
    [leads, ...Object.values(LeadStage).map((stage) => stages[stage]), ordered, conversionRate / 100, orders, sales];
  const sheet = addSheet(
    workbook,
    'الملخص',
    [
      ['الخدمة', 32], ['المجال', 20], ['العملاء المحتملون', 18],
      ...Object.values(LeadStage).map((stage): [string, number] => [stageLabels[stage], 12]),
      ['طلبوا الخدمة', 14], ['نسبة التحويل', 14], ['الطلبات', 12], [`المبيعات (${currency})`, 18],
    ],
    services.map((service) => [service.name, service.domain_name, ...cells(service)]),
  );
  sheet.addRow(['الإجمالي دون تكرار', '', ...cells(total)]).font = { bold: true };
  sheet.getColumn(10).numFmt = '0.0%';
  sheet.getColumn(12).numFmt = '#,##0.00';
  sheet.addRow([]);
  if (withoutService !== null) sheet.addRow(['تم التواصل معهم دون اختيار خدمة', '', withoutService]);
  sheet.addRow(['العميل أو الطلب الذي فيه خدمتان يُحسب في كل منهما، ويُحسب مرة واحدة في الإجمالي.']);
}

/** One row per service of a record, so that filtering by a service gives its number in the summary. */
function addRecords(workbook: ExcelJS.Workbook, metric: ReportMetric, currency: string, records: ReportRecord[]): void {
  const customer = ({ customer_name, phone, domain_name }: ReportRecord): Cell[] => [customer_name, phone, domain_name];
  const customerColumns: [string, number][] = [['العميل', 28], ['الهاتف', 20], ['المجال', 20]];
  if (metric === ReportMetric.ORDERS) {
    const sheet = addSheet(
      workbook,
      sheetNames[metric],
      [
        ['رقم الطلب', 24], ...customerColumns, ['الخدمة', 32], ['الكمية', 10], [`المبيعات (${currency})`, 18],
        ['حالة الطلب', 14], ['الموظف', 22], ['المصدر', 20], ['التاريخ', 14],
      ],
      records.flatMap((record) =>
        record.services.map(({ name, quantity, total }) => [
          record.order_number, ...customer(record), name, quantity ?? null, total ?? null,
          orderLabels[record.state as OrderStatus], record.employee, record.source, record.date,
        ]),
      ),
    );
    sheet.getColumn(7).numFmt = '#,##0.00';
    sheet.getColumn(11).numFmt = 'yyyy-mm-dd';
    return;
  }
  const withServices = metric !== ReportMetric.WITHOUT_SERVICE;
  const sheet = addSheet(
    workbook,
    sheetNames[metric],
    [
      ...customerColumns, ...(withServices ? ([['الخدمة', 32], ['حالة الخدمة', 14]] as [string, number][]) : []),
      ['المرحلة', 14], ['الموظف', 22], ['المصدر', 20], [withServices ? 'تاريخ التسجيل' : 'آخر تواصل', 14],
    ],
    records.flatMap((record) => {
      const rest = [stageLabels[record.state as LeadStage], record.employee, record.source, record.date];
      if (!withServices) return [[...customer(record), ...rest]];
      return record.services
        .filter(({ status }) => metric !== ReportMetric.ORDERED || status === InterestStatus.ORDERED)
        .map(({ name, status }) => [...customer(record), name, interestLabels[status!], ...rest]);
    }),
  );
  sheet.getColumn(withServices ? 9 : 7).numFmt = 'yyyy-mm-dd';
}

export async function reportWorkbook(
  report: ServiceReport | null,
  currency: string,
  lists: { metric: ReportMetric; records: ReportRecord[] }[],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Hala CRM';
  if (report) addSummary(workbook, report);
  for (const { metric, records } of lists) addRecords(workbook, metric, currency, records);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
