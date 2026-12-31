/** The link of a number with its phone. */
export type WhatsAppConnection = 'unlinked' | 'linking' | 'connected' | 'reconnecting' | 'unlinking';

export type WhatsAppLinkError =
  | 'qr_expired'
  | 'logged_out'
  | 'banned'
  | 'replaced'
  | 'other_number'
  | 'number_in_use'
  | 'session_unreadable';

export const LINK_ERRORS: Record<WhatsAppLinkError, string> = {
  qr_expired: 'انتهت صلاحية الرمز قبل مسحه. اطلب رمزاً جديداً.',
  logged_out: 'تم فصل الرقم من الهاتف. اربطه مرة أخرى لاستكمال المحادثات.',
  banned: 'أوقف واتساب هذا الرقم. راجع تطبيق واتساب على الهاتف.',
  replaced: 'الجلسة مفتوحة في مكان آخر. سنحاول الاتصال مرة أخرى بعد دقائق.',
  other_number: 'مُسح الرمز من هاتف برقم مختلف. استخدم الهاتف نفسه، أو أضف الرقم الجديد كرقم مستقل.',
  number_in_use: 'هذا الهاتف مرتبط برقم آخر مضاف في النظام.',
  session_unreadable: 'تعذرت قراءة الجلسة المحفوظة لأن مفتاح التشفير تغير. افصل الرقم ثم اربطه من جديد.',
};

export type LinkTone = 'positive' | 'warning' | 'critical' | 'neutral';

/** What the badge of a number says. */
export function connectionBadge(account: {
  status: 'active' | 'inactive';
  connection: WhatsAppConnection;
  connection_error?: WhatsAppLinkError | null;
}): { label: string; tone: LinkTone } {
  if (account.status === 'inactive') return { label: 'متوقف', tone: 'neutral' };
  if (account.connection === 'connected') return { label: 'متصل', tone: 'positive' };
  if (account.connection === 'reconnecting') return { label: 'جاري إعادة الاتصال', tone: 'warning' };
  if (account.connection === 'linking') return { label: 'بانتظار مسح الرمز', tone: 'warning' };
  if (account.connection === 'unlinking') return { label: 'جاري الفصل', tone: 'neutral' };
  return { label: 'غير مرتبط', tone: account.connection_error ? 'critical' : 'neutral' };
}

/** Whether messages may be sent from the number, now or once it is connected again. */
export const isLinked = ({ status, connection }: { status: string; connection: string }): boolean =>
  status === 'active' && (connection === 'connected' || connection === 'reconnecting');

/** WhatsApp sometimes hides the number of a customer and gives only an identity. */
export const isHiddenNumber = (phone?: string | null): boolean => (phone || '').startsWith('lid:');
