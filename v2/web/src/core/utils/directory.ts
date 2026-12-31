export type DirectoryKind = 'company' | 'individual';
export type DirectoryFieldKey = 'name' | 'country' | 'detail' | 'whatsapp' | 'email' | 'notes';
export type ColumnMapping = Partial<Record<DirectoryFieldKey, number>>;
export type RowAction = 'create' | 'update' | 'ignore';
export type RowGroup = 'new' | 'review' | 'invalid';

export interface RowDecision {
  action: RowAction;
  record_id?: string;
}

interface DirectoryField {
  key: DirectoryFieldKey;
  label: string;
  required: boolean;
  /** Titles by which the column is recognised. */
  names: string[];
}

export interface DirectoryTexts {
  title: string;
  /** After a number. */
  unit: string;
  searchPlaceholder: string;
  detail: string;
  noOwner: string;
  none: string;
  noneFiltered: string;
  importTitle: string;
  importNeeds: string;
  importOwners: string;
  importShared: string;
  importCountry: string;
  importReview: string;
  createSeparate: string;
  columnsProblem: string;
}

/** The two directories have the same screens. This is everything in which they differ. */
export const DIRECTORIES: Record<DirectoryKind, { path: string; fields: DirectoryField[]; text: DirectoryTexts }> = {
  company: {
    path: 'companies',
    fields: [
      { key: 'name', label: 'اسم الشركة', required: true, names: ['اسم الشركة', 'الشركة', 'company name', 'company', 'name', 'الاسم'] },
      { key: 'country', label: 'الدولة', required: true, names: ['الدولة', 'البلد', 'country'] },
      { key: 'detail', label: 'القطاع', required: false, names: ['القطاع', 'النشاط', 'المجال', 'sector', 'industry'] },
      { key: 'whatsapp', label: 'واتساب', required: false, names: ['واتساب', 'رقم واتساب', 'whatsapp', 'الجوال', 'الهاتف', 'رقم الهاتف', 'mobile', 'phone'] },
      { key: 'email', label: 'البريد الإلكتروني', required: false, names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
      { key: 'notes', label: 'ملاحظات', required: false, names: ['ملاحظات', 'ملاحظة', 'notes', 'note'] },
    ],
    text: {
      title: 'الشركات', unit: 'شركة', searchPlaceholder: 'ابحث بالاسم أو الرقم أو البريد أو القطاع...', detail: 'القطاع', noOwner: 'غير مسندة',
      none: 'لا توجد شركات بعد', noneFiltered: 'لا توجد شركات بهذه التصفية',
      importTitle: 'استيراد شركات من ملف', importNeeds: 'يجب أن يحتوي على اسم الشركة والدولة.',
      importOwners: 'من سيتابع هذه الشركات؟', importShared: 'ستوزّع الشركات عليهم بالتناوب.', importCountry: 'إسناد شركات دولة محددة فقط',
      importReview: 'تشبه شركات محفوظة أو صفوفًا أخرى في الملف. لن تُستورد ما لم تغيّر القرار.', createSeparate: 'إضافة كشركة منفصلة',
      columnsProblem: 'اختر عمود اسم الشركة وعمود الدولة.',
    },
  },
  individual: {
    path: 'individuals',
    fields: [
      { key: 'name', label: 'الاسم', required: true, names: ['الاسم', 'الاسم الكامل', 'اسم العميل', 'العميل', 'full name', 'name', 'customer', 'client'] },
      { key: 'whatsapp', label: 'واتساب', required: false, names: ['واتساب', 'رقم واتساب', 'whatsapp', 'الجوال', 'رقم الجوال', 'الهاتف', 'رقم الهاتف', 'mobile', 'phone'] },
      { key: 'email', label: 'البريد الإلكتروني', required: false, names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
      { key: 'country', label: 'الدولة', required: false, names: ['الدولة', 'البلد', 'country'] },
      { key: 'detail', label: 'الخدمة المطلوبة', required: false, names: ['الخدمة المطلوبة', 'الخدمة', 'نوع الخدمة', 'نوع التأشيرة', 'التأشيرة', 'service', 'visa type', 'visa'] },
      { key: 'notes', label: 'ملاحظات', required: false, names: ['ملاحظات', 'ملاحظة', 'notes', 'note'] },
    ],
    text: {
      title: 'الأفراد', unit: 'فرد', searchPlaceholder: 'ابحث بالاسم أو الرقم أو البريد أو الخدمة...', detail: 'الخدمة المطلوبة', noOwner: 'غير مسند',
      none: 'لا يوجد أفراد بعد', noneFiltered: 'لا يوجد أفراد بهذه التصفية',
      importTitle: 'استيراد أفراد من ملف', importNeeds: 'يجب أن يحتوي على الاسم ورقم واتساب أو بريد إلكتروني.',
      importOwners: 'من سيتابع هؤلاء الأفراد؟', importShared: 'سيوزّع الأفراد عليهم بالتناوب.', importCountry: 'إسناد أفراد دولة محددة فقط',
      importReview: 'يتكرر رقمهم أو بريدهم في سجل محفوظ أو صف آخر. لن يُستوردوا ما لم تغيّر القرار.', createSeparate: 'إضافة كفرد منفصل',
      columnsProblem: 'اختر عمود الاسم، وعمود واتساب أو البريد الإلكتروني.',
    },
  },
};

const titleKey = (value: string): string =>
  value.normalize('NFKC').trim().replace(/[_\s]+/g, ' ').replace(/[أإآ]/g, 'ا').toLowerCase();

/** Suggests a column only when its title is a known name; the user can change every choice. */
export function matchColumns<K extends string>(fields: { key: K; names: string[] }[], headers: string[]): Partial<Record<K, number>> {
  const titles = headers.map(titleKey);
  const mapping: Partial<Record<K, number>> = {};
  const used = new Set<number>();
  for (const { key, names } of fields) {
    const index = names.map((name) => titles.indexOf(titleKey(name))).find((found) => found >= 0 && !used.has(found));
    if (index === undefined) continue;
    mapping[key] = index;
    used.add(index);
  }
  return mapping;
}

export const guessColumns = (kind: DirectoryKind, headers: string[]): ColumnMapping => matchColumns(DIRECTORIES[kind].fields, headers);

/** Why the file cannot be compared with these columns, or ''. */
export function mappingProblem(kind: DirectoryKind, mapping: ColumnMapping): string {
  const { fields, text } = DIRECTORIES[kind];
  const isIncomplete =
    fields.some(({ key, required }) => required && mapping[key] === undefined) ||
    (kind === 'individual' && mapping.whatsapp === undefined && mapping.email === undefined);
  if (isIncomplete) return text.columnsProblem;
  const columns = Object.values(mapping);
  return new Set(columns).size === columns.length ? '' : 'اخترت العمود نفسه لأكثر من خانة.';
}

interface Row {
  row: number;
  status: 'new' | 'duplicate' | 'ambiguous' | 'invalid';
  country: string | null;
}

export const groupOfRow = ({ status }: Row): RowGroup => (status === 'new' || status === 'invalid' ? status : 'review');

/** Only new rows are imported unless the user decides otherwise. */
export const decisionOf = (row: Row, decisions: Record<number, RowDecision>): RowDecision =>
  decisions[row.row] ?? { action: row.status === 'new' ? 'create' : 'ignore' };

const countryKey = (value: string) => value.normalize('NFKC').toLowerCase();

/** One spelling of each country among the rows that can be imported. */
export function countriesOf(rows: Row[]): string[] {
  const known = new Map<string, string>();
  for (const { status, country } of rows)
    if (status !== 'invalid' && country && !known.has(countryKey(country))) known.set(countryKey(country), country);
  return [...known.values()].sort((a, b) => a.localeCompare(b, 'ar'));
}

/** Who will get each row. The API gives them out in the same way. */
export function ownersOfRows(
  rows: Row[], decisions: Record<number, RowDecision>, ownerIds: string[], country: string,
): Map<number, string> {
  const owners = new Map<number, string>();
  if (!ownerIds.length) return owners;
  for (const row of rows) {
    if (decisionOf(row, decisions).action === 'ignore') continue;
    if (country && (!row.country || countryKey(row.country) !== countryKey(country))) continue;
    owners.set(row.row, ownerIds[owners.size % ownerIds.length]);
  }
  return owners;
}
