import { DirectoryKind, DirectoryRecord } from './entities/directory-record.entity';

export type DirectoryFieldKey = 'name' | 'country' | 'detail' | 'whatsapp' | 'email' | 'notes';
export type DirectoryValues = Pick<DirectoryRecord, DirectoryFieldKey>;

export interface DirectoryField {
  key: DirectoryFieldKey;
  label: string;
  max: number;
  /** The reason shown for a row without this value. Fields without it are optional. */
  missing?: string;
}

/** Everything that differs between the two directories. */
export interface DirectoryRules {
  /** Name of the directory in the audit log. */
  title: string;
  fields: DirectoryField[];
  /** Set when a row must have a WhatsApp number or an e-mail address. */
  missingContact?: string;
  /** Different people often share a name, so for them it never marks a duplicate. */
  matchByNameAndCountry: boolean;
  ambiguous: string;
  duplicate: string;
}

export const DIRECTORIES: Record<DirectoryKind, DirectoryRules> = {
  [DirectoryKind.COMPANY]: {
    title: 'دليل الشركات',
    fields: [
      { key: 'name', label: 'اسم الشركة', max: 160, missing: 'اسم الشركة مفقود' },
      { key: 'country', label: 'الدولة', max: 100, missing: 'الدولة مفقودة' },
      { key: 'detail', label: 'القطاع', max: 120 },
      { key: 'whatsapp', label: 'واتساب', max: 50 },
      { key: 'email', label: 'البريد', max: 254 },
      { key: 'notes', label: 'الملاحظات', max: 1000 },
    ],
    matchByNameAndCountry: true,
    ambiguous: 'توجد أكثر من شركة مطابقة؛ اختر سجلًا للمراجعة أو تجاهل الصف',
    duplicate: 'الشركة موجودة مسبقًا؛ راجع الفروق قبل التحديث',
  },
  [DirectoryKind.INDIVIDUAL]: {
    title: 'دليل الأفراد',
    fields: [
      { key: 'name', label: 'الاسم', max: 160, missing: 'الاسم مفقود' },
      { key: 'whatsapp', label: 'واتساب', max: 50 },
      { key: 'email', label: 'البريد', max: 254 },
      { key: 'country', label: 'الدولة', max: 100 },
      { key: 'detail', label: 'الخدمة المطلوبة', max: 120 },
      { key: 'notes', label: 'الملاحظات', max: 1000 },
    ],
    missingContact: 'يلزم رقم واتساب أو بريد إلكتروني',
    matchByNameAndCountry: false,
    ambiguous: 'يوجد أكثر من فرد مطابق؛ اختر سجلًا للمراجعة أو تجاهل الصف',
    duplicate: 'الفرد موجود مسبقًا؛ راجع الفروق قبل التحديث',
  },
};
