import type { DriveGrant, DriveItem, DriveLevel, DriveStatus } from '../api/drive.api';

type Tone = 'neutral' | 'positive' | 'warning' | 'critical';
type Connection = NonNullable<DriveStatus['connection']>;

export const DRIVE_LEVELS: { value: DriveLevel; label: string; hint: string }[] = [
  { value: 'view', label: 'عرض', hint: 'فتح الملفات وتنزيلها' },
  { value: 'edit', label: 'تعديل', hint: 'عرض، مع الرفع وإنشاء المجلدات وتغيير الأسماء ورفع نسخة جديدة' },
  { value: 'manage', label: 'إدارة', hint: 'تعديل، مع النقل والحذف' },
];

/** How the connection is doing, in words. */
export function driveStatus({ problem, is_listed, synced_at }: Connection): { label: string; tone: Tone; hint?: string } {
  if (problem === 'access') return { label: 'يحتاج تجديد', tone: 'critical', hint: 'لم يعد لدى النظام إذن على حساب Google Drive، فتوقف تحديث الملفات.' };
  if (problem === 'setup') return { label: 'يحتاج مراجعة', tone: 'critical', hint: 'رفض Google إعدادات النظام. راجع مشروع Google الخاص بـ Drive.' };
  if (problem === 'connection') return { label: 'في انتظار Google', tone: 'warning', hint: 'لم يكتمل آخر تحديث. ستتكرر المحاولة تلقائياً.' };
  if (!is_listed || !synced_at) return { label: 'جاري قراءة الملفات', tone: 'warning', hint: 'أول قراءة للملفات قد تأخذ عدة دقائق. تظهر الملفات هنا بالتدريج.' };
  return { label: 'متصل', tone: 'positive' };
}

/** How the customers in the contacts of the account are doing. */
export function contactsStatus(contacts: Connection['contacts']): { label: string; tone: Tone; hint?: string } {
  if (!contacts) return { label: 'غير مفعّل', tone: 'neutral' };
  if (contacts.problem === 'access') return { label: 'يحتاج تجديد', tone: 'critical', hint: 'لم يعد لدى النظام إذن على جهات الاتصال. اضغط «تجديد الإذن».' };
  if (contacts.problem === 'setup') return { label: 'يحتاج مراجعة', tone: 'critical', hint: 'رفض Google الطلب. تأكد من تفعيل People API في مشروع Google الخاص بـ Drive.' };
  if (contacts.problem) return { label: 'في انتظار Google', tone: 'warning', hint: 'لم يكتمل آخر تحديث. ستتكرر المحاولة تلقائياً.' };
  return contacts.synced_at ? { label: 'مفعّل', tone: 'positive' } : { label: 'جاري الإضافة', tone: 'warning' };
}

/** Only these are shown inside the page. Others could bring code with them, or cannot be shown. */
const SHOWN = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** The type in which the browser can show the file itself. Null: download it. */
export function previewType({ mime_type, export_as }: Pick<DriveItem, 'mime_type' | 'export_as'>): string | null {
  if (export_as) return export_as === 'pdf' ? 'application/pdf' : null;
  return SHOWN.includes(mime_type) ? mime_type : null;
}

export const downloadName = ({ name, export_as }: Pick<DriveItem, 'name' | 'export_as'>) => (export_as ? `${name}.${export_as}` : name);

export function driveKind({ is_folder, mime_type, name }: Pick<DriveItem, 'is_folder' | 'mime_type' | 'name'>): 'folder' | 'excel' | 'pdf' | 'image' | 'other' {
  if (is_folder) return 'folder';
  if (/spreadsheet|ms-excel|csv/.test(mime_type) || /\.(xlsx?|csv)$/i.test(name)) return 'excel';
  if (mime_type === 'application/pdf') return 'pdf';
  return mime_type.startsWith('image/') ? 'image' : 'other';
}

/** One choice stands for an employee or a role. */
export const granteeOf = ({ user_id, role }: DriveGrant) => (user_id ? `user:${user_id}` : `role:${role ?? ''}`);
export function grantFor(grantee: string, level: DriveLevel): DriveGrant {
  const [kind, id] = [grantee.slice(0, 4), grantee.slice(5)];
  return kind === 'user' ? { user_id: id, level } : { role: id, level };
}
