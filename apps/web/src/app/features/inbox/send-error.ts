import { HttpErrorResponse } from '@angular/common/http';
import { ApiError } from '../../core/api-error';

const REASONS: Record<string, string> = {
  RECIPIENT_NOT_REGISTERED: 'لم يتم العثور على هذا الرقم في واتساب. تحقق من رمز الدولة والرقم.',
  RECIPIENT_LOOKUP_FAILED: 'تعذر التحقق من الرقم عبر واتساب. حاول مرة أخرى لاحقًا.',
  'bad-request': 'رفض واتساب الطلب. تحقق من الرقم وحالة الحساب ثم أعد المحاولة.',
  ACCOUNT_NOT_RUNNING: 'رقم واتساب غير متصل. أعد المحاولة بعد عودة الاتصال.',
  ACCOUNT_DISABLED: 'رقم واتساب موقوف. أعد تفعيله من إدارة الأرقام ثم أعد المحاولة.',
  UNSUPPORTED_BY_PROVIDER: 'هذا النوع من الرسائل غير مدعوم لهذا الرقم.',
  MEDIA_MISSING: 'لم يعد الملف متاحًا. أرفقه من جديد في رسالة أخرى.',
  MEDIA_TOO_LARGE: 'حجم الملف أكبر من المسموح.',
  REPLY_TARGET_MISSING: 'لم تعد الرسالة التي ترد عليها متاحة.',
  REACTION_TARGET_MISSING: 'لم تعد الرسالة التي تتفاعل معها متاحة.',
  'Media exceeds size limit': 'حجم الملف أكبر من المسموح.',
  'Unsupported media format': 'صيغة الملف غير مدعومة.',
  'Video must use H.264': 'صيغة الفيديو غير مدعومة. استخدم فيديو MP4 بترميز H.264.',
  'Invalid WhatsApp destination': 'الرقم غير صالح. اكتبه مع رمز الدولة.',
  'Media already used': 'أُرسل هذا الملف من قبل. أرفقه من جديد لإرساله مرة أخرى.',
  'Message cannot be retried': 'هذه الرسالة لا تحتاج إلى إعادة محاولة. حدّث الصفحة لمعرفة حالتها.'
};
const STATUSES: Record<number, string> = {
  0: 'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.',
  403: 'ليس لديك صلاحية لهذا الإجراء على هذا الرقم.',
  404: 'لم يعد هذا العنصر متاحًا. حدّث الصفحة.',
  413: 'حجم الملف أكبر من المسموح.',
  429: 'أرسلت رسائل كثيرة بسرعة. انتظر دقيقة ثم أعد المحاولة.'
};

export interface SendFailure {
  text: string;
  code?: string;
  /** Set when the server kept the message, so it can be retried there. */
  messageId?: string;
  /** The server may have received the request, so sending again must reuse its identifier. */
  unconfirmed: boolean;
}

export function sendFailure(error: unknown, fallback: string): SendFailure {
  const status = error instanceof ApiError || error instanceof HttpErrorResponse ? error.status : undefined;
  const raw = error instanceof ApiError ? error.body : error instanceof HttpErrorResponse ? error.error as unknown : undefined;
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const read = (key: string) => typeof body[key] === 'string' ? body[key] : undefined;
  const code = read('code'); const message = read('message'); const messageId = read('messageId');
  const arabic = message && /[\u0600-\u06ff]/.test(message) ? message : undefined;
  return { code, messageId, unconfirmed: !messageId && (status === undefined || status === 0 || status >= 500),
    text: REASONS[code ?? ''] ?? REASONS[message ?? ''] ?? arabic ?? STATUSES[status ?? -1] ?? fallback };
}

/** WhatsApp can return any technical text; show it only when it is already readable Arabic. */
export function failureLabel(reason: string): string {
  return REASONS[reason] ?? (/[\u0600-\u06ff]/.test(reason) ? reason : 'لم يقبل واتساب الرسالة. أعد المحاولة، أو راجع حالة الرقم.');
}
