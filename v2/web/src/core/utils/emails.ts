import type { EmailItem, Mailbox } from '../api/emails.api';

type Tone = 'neutral' | 'positive' | 'warning' | 'critical';

/** How a reply is doing, in words. Null for e-mail that arrived. */
export function emailStatus({ status, error }: Pick<EmailItem, 'status' | 'error'>): { label: string; tone: Tone; hint?: string } | null {
  switch (status) {
    case 'queued':
      return { label: 'في انتظار الإرسال', tone: 'neutral' };
    case 'sending':
      return { label: 'جاري الإرسال', tone: 'neutral' };
    case 'sent':
      return error === 'copy_not_saved'
        ? { label: 'تم الإرسال', tone: 'positive', hint: 'وصل الرد لخادم البريد، لكن لم تُحفظ نسخة منه في مجلد المرسل.' }
        : { label: 'تم الإرسال', tone: 'positive' };
    case 'unknown':
      return { label: 'غير مؤكد', tone: 'warning', hint: 'انقطع الاتصال قبل تأكيد الإرسال. راجع مجلد المرسل أو اسأل العميل قبل إعادة الإرسال.' };
    case 'failed':
      return {
        label: 'لم يُرسل', tone: 'critical',
        hint: error === 'rejected' ? 'رفض خادم البريد الرسالة. تأكد من عنوان العميل.' : 'تعذّر الوصول إلى خادم البريد. راجع إعدادات الصندوق ثم أعد الإرسال.',
      };
    default:
      return null;
  }
}

const MAILBOX_ERRORS: Record<NonNullable<Mailbox['error']>, string> = {
  login: 'رفض خادم البريد اسم المستخدم أو كلمة المرور. عدّل الصندوق وأدخل كلمة المرور الصحيحة.',
  connection: 'تعذّرت قراءة الصندوق. تأكد من اسم الخادم والمنفذ؛ ستتكرر المحاولة تلقائياً.',
  password_unreadable: 'لا يمكن فتح كلمة المرور المحفوظة بمفتاح التشفير الحالي. أدخلها من جديد.',
};

export function mailboxStatus({ is_active, error, synced_at }: Pick<Mailbox, 'is_active' | 'error' | 'synced_at'>): { label: string; tone: Tone; hint?: string } {
  if (!is_active) return { label: 'متوقف', tone: 'neutral' };
  if (error) return { label: 'يحتاج مراجعة', tone: 'critical', hint: MAILBOX_ERRORS[error] };
  return synced_at ? { label: 'متصل', tone: 'positive' } : { label: 'في انتظار أول قراءة', tone: 'warning' };
}

/** Who uses a mailbox, in words. */
export function mailboxUsers(user_ids: string[] | null): string {
  if (!user_ids) return 'كل موظفي المجال';
  const count = user_ids.length;
  if (count === 0) return 'مدير النظام فقط';
  if (count <= 2) return count === 1 ? 'موظف واحد' : 'موظفان';
  return count <= 10 ? `${count} موظفين` : `${count} موظفاً`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The e-mail that a reply in the thread answers: the last one that can be answered. */
export const lastToAnswer = <T extends Pick<EmailItem, 'can_reply'>>(thread: T[]): T | undefined =>
  thread.filter(({ can_reply }) => can_reply).at(-1);
