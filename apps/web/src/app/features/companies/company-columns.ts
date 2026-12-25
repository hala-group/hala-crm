export const COMPANY_FIELDS = [
  { key: 'companyName', label: 'اسم الشركة', required: true, names: ['اسم الشركة', 'الشركة', 'company name', 'company', 'name', 'الاسم'] },
  { key: 'country', label: 'الدولة', required: true, names: ['الدولة', 'البلد', 'country'] },
  { key: 'sector', label: 'القطاع', required: false, names: ['القطاع', 'النشاط', 'المجال', 'sector', 'industry'] },
  { key: 'whatsapp', label: 'واتساب', required: false, names: ['واتساب', 'رقم واتساب', 'whatsapp', 'الجوال', 'الهاتف', 'رقم الهاتف', 'mobile', 'phone'] },
  { key: 'email', label: 'البريد الإلكتروني', required: false, names: ['البريد الإلكتروني', 'البريد', 'الإيميل', 'email', 'e-mail'] },
  { key: 'notes', label: 'ملاحظات', required: false, names: ['ملاحظات', 'ملاحظة', 'notes', 'note'] }
] as const;

export type CompanyField = (typeof COMPANY_FIELDS)[number]['key'];
export type ColumnMapping = Partial<Record<CompanyField, number>>;

const plain = (value: string): string => value.normalize('NFKC').trim().replace(/[_\s]+/g, ' ').replace(/[أإآ]/g, 'ا').toLowerCase();

/** Suggests a column only when its title is a known name; the user can change every choice. */
export function guessColumns(headers: readonly string[]): ColumnMapping {
  const titles = headers.map(plain);
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  for (const field of COMPANY_FIELDS) {
    const index = field.names.map(name => titles.indexOf(plain(name))).find(found => found >= 0 && !used.has(found));
    if (index === undefined) continue;
    mapping[field.key] = index;
    used.add(index);
  }
  return mapping;
}

export function mappingError(mapping: ColumnMapping): string {
  if (mapping.companyName === undefined || mapping.country === undefined) return 'اختر عمود اسم الشركة وعمود الدولة.';
  const columns = Object.values(mapping);
  return new Set(columns).size === columns.length ? '' : 'اخترت العمود نفسه لأكثر من خانة.';
}
