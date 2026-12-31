import type { Lead } from '../leads/entities/lead.entity';
import type { CalendarEvent } from './google-calendar.client';

const LENGTH_MS = 30 * 60_000;
const REMIND_MINUTES = 10;

/** Google shows descriptions as HTML, and names can come from strangers. */
const plain = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Phone numbers stay in the CRM, also when a customer has no other name. */
function nameFor(name: string | undefined): string {
  if (name && /\p{L}/u.test(name)) return name.trim();
  const digits = name?.replace(/\D/g, '') ?? '';
  return digits ? `عميل ينتهي رقمه بـ ${digits.slice(-4)}` : 'عميل محتمل';
}

/** What an employee sees in Google Calendar for the follow-up of a lead. */
export function followUpEvent({ id, customer, domain, follow_up_at, reminder_note }: Lead, origin: string): CalendarEvent {
  const url = `${origin}/leads?leadId=${id}`;
  const lines = [
    domain?.name && `المجال: ${plain(domain.name)}`,
    reminder_note && `الملاحظة: ${plain(reminder_note)}`,
    `فتح العميل في النظام: ${url}`,
  ];
  return {
    summary: `متابعة: ${nameFor(customer?.name)}`,
    description: lines.filter(Boolean).join('\n'),
    start: { dateTime: follow_up_at!.toISOString() },
    end: { dateTime: new Date(follow_up_at!.getTime() + LENGTH_MS).toISOString() },
    source: { title: 'Hala CRM', url },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: REMIND_MINUTES }] },
    visibility: 'private',
    // Brings back an event that was deleted in Google.
    status: 'confirmed',
  };
}
