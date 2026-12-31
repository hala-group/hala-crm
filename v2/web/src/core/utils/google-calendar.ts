import type { CalendarProblem, GoogleCalendarStatus } from '../api/google-calendar.api';

type Tone = 'neutral' | 'positive' | 'warning' | 'critical';

const PROBLEMS: Record<CalendarProblem, { label: string; tone: Tone; hint: string }> = {
  access: { label: 'يحتاج تجديد', tone: 'critical', hint: 'لم يعد لدى النظام إذن على حسابك في جوجل، فتوقف تحديث التقويم. اضغط «تجديد الربط».' },
  setup: { label: 'يحتاج مراجعة', tone: 'critical', hint: 'رفض جوجل إعدادات النظام. أبلغ مدير النظام ليراجع مشروع جوجل.' },
  connection: { label: 'في انتظار جوجل', tone: 'warning', hint: 'لم يرد جوجل في آخر محاولة. ستتكرر المحاولة تلقائياً.' },
};

/** How the connection is doing, in words. */
export function calendarStatus({ problem, synced_at }: NonNullable<GoogleCalendarStatus['connection']>): { label: string; tone: Tone; hint?: string } {
  if (problem) return PROBLEMS[problem];
  return synced_at ? { label: 'متصل', tone: 'positive' } : { label: 'جاري التجهيز', tone: 'warning' };
}

/** What Google added to the address when it sent the user back. */
export function readGoogleReturn(search: string): { code: string; state: string } | { error: string } {
  const query = new URLSearchParams(search);
  const [code, state] = [query.get('code'), query.get('state')];
  if (query.get('error') === 'access_denied') return { error: 'لم توافق على الربط في صفحة جوجل، فلم يتغير شيء.' };
  if (query.has('error') || !code || !state) return { error: 'لم يكتمل الربط مع جوجل. ابدأ من جديد.' };
  return { code, state };
}
