import { matchColumns } from './directory.ts';

export type ListField = 'phone' | 'name' | 'services' | 'notes' | 'city' | 'country' | 'email' | 'source';
export type ListMapping = Partial<Record<ListField, number>>;

export const BATCH_MAX = 100;

export const LIST_FIELDS: { key: ListField; label: string; names: string[] }[] = [
  {
    key: 'phone', label: 'رقم الهاتف *',
    names: ['رقم الهاتف *', 'رقم الهاتف', 'الهاتف', 'الرقم', 'رقم', 'رقم الجوال', 'الجوال', 'الموبايل', 'رقم الموبايل', 'واتساب', 'رقم واتساب', 'phone', 'phone number', 'mobile', 'number', 'whatsapp', 'telefon'],
  },
  { key: 'name', label: 'الاسم', names: ['اسم العميل *', 'اسم العميل', 'الاسم', 'الاسم الكامل', 'العميل', 'name', 'full name', 'customer', 'client'] },
  { key: 'services', label: 'الخدمات', names: ['الخدمات (افصل بينها بفاصلة)', 'الخدمات', 'الخدمة', 'services', 'service'] },
  { key: 'notes', label: 'ملاحظات', names: ['ملاحظات أولية', 'ملاحظات', 'ملاحظة', 'notes', 'note'] },
  { key: 'city', label: 'المدينة', names: ['المدينة', 'city'] },
  { key: 'country', label: 'الدولة', names: ['الدولة', 'البلد', 'country'] },
  { key: 'email', label: 'البريد الإلكتروني', names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
  { key: 'source', label: 'المصدر', names: ['مصدر العميل', 'المصدر', 'source'] },
];

export const guessListColumns = (headers: string[]): ListMapping => matchColumns(LIST_FIELDS, headers);

/** Why the file cannot be read with these columns, or ''. */
export function listMappingProblem(mapping: ListMapping): string {
  if (mapping.phone === undefined) return 'اختر عمود رقم الهاتف.';
  const columns = Object.values(mapping);
  return new Set(columns).size === columns.length ? '' : 'اخترت العمود نفسه لأكثر من خانة.';
}

/** Why the list cannot be given out in batches of this size, or ''. */
export function batchSizeProblem(text: string): string {
  const size = Number(text);
  return Number.isInteger(size) && size >= 1 && size <= BATCH_MAX ? '' : `اكتب رقماً من 1 إلى ${BATCH_MAX}.`;
}

/** What each employee will get, in words. The rows are given out in turn. */
export function shareText(numbers: number, employees: number, batchSize: number): string {
  if (!numbers || !employees) return '';
  const most = Math.ceil(numbers / employees);
  const least = Math.floor(numbers / employees);
  const batches = Math.ceil(most / batchSize);
  const share = most === least ? `${most}` : `${least} أو ${most}`;
  return `لكل موظف ${share} رقم، ${batches === 1 ? 'في دفعة واحدة' : `على ${batches} دفعات بحد أقصى`}.`;
}

export const QUEUE_STATUS: Record<string, { label: string; tone: 'neutral' | 'warning' | 'positive' | 'info' }> = {
  waiting: { label: 'لم يظهر بعد', tone: 'neutral' },
  open: { label: 'في الدفعة الحالية', tone: 'warning' },
  done: { label: 'تمت المتابعة', tone: 'positive' },
  dropped: { label: 'خرج دون نتيجة', tone: 'info' },
};
