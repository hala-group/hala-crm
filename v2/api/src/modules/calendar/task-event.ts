import { createHash } from 'node:crypto';
import { NOTES_MAX, type Task, TASK_COLORS, TITLE_MAX } from '../tasks/entities/task.entity';
import type { GoogleEvent, NewTaskEvent, TaskEvent } from './google-calendar.client';

const DAY_MS = 86_400_000;
/** At Google, every event has an end. A task without one gets this. */
export const LENGTH_MS = 30 * 60_000;
const REMIND_MINUTES = 10;
/** Google events cannot be done, so this stands before the title of those that are. */
const DONE = '✓ ';
const DONE_START = /^\s*[✓✔✅☑]\uFE0F?\s*/u;

export type TaskContent = Pick<Task, 'title' | 'notes' | 'due_at' | 'ends_at' | 'color' | 'is_all_day' | 'is_done'>;
export interface EventLength {
  is_all_day: boolean;
  length_ms: number | null;
}

/** Without an end and a color, the hash is the one from before tasks had them, so that stored ones still hold. */
export const hashOf = ({ title, notes, due_at, ends_at, color, is_all_day, is_done }: TaskContent): string => {
  const more = ends_at || color ? [ends_at?.toISOString() ?? null, color ?? null] : [];
  return createHash('sha256').update(JSON.stringify([title, notes || null, due_at?.toISOString() ?? null, is_all_day, is_done, ...more])).digest('hex');
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Google shows descriptions as HTML, and its editor writes them so. */
export function textOf(html: string): string {
  return html
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|ul|ol)>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = decimal ? Number(decimal) : parseInt(hex!, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const htmlOf = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Cuts between characters, not within one that takes two units. */
const cut = (text: string, length: number) => (text.length <= length ? text : text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '').trimEnd());

/** The task that an event stands for; null when it has no usable date. */
export function readEvent({ summary = '', description = '', start, end, colorId }: GoogleEvent): (TaskContent & { length_ms: number }) | null {
  const is_all_day = Boolean(start?.date);
  const due_at = new Date(is_all_day ? `${start!.date}T00:00:00Z` : (start?.dateTime ?? ''));
  if (Number.isNaN(due_at.getTime())) return null;
  const until = new Date(is_all_day ? `${end?.date}T00:00:00Z` : (end?.dateTime ?? '')).getTime();
  const length_ms = until >= due_at.getTime() ? until - due_at.getTime() : is_all_day ? DAY_MS : LENGTH_MS;
  return {
    title: cut(summary.replace(DONE_START, '').trim(), TITLE_MAX) || 'بدون عنوان',
    notes: cut(textOf(description), NOTES_MAX) || null,
    due_at,
    ends_at: is_all_day || !length_ms ? null : new Date(due_at.getTime() + length_ms),
    color: TASK_COLORS[Number(colorId) - 1] ?? null,
    is_all_day,
    is_done: DONE_START.test(summary),
    length_ms,
  };
}

/** The event for a task that has a date. Several whole days at Google stay that many. */
export function taskEvent({ title, notes, due_at, ends_at, color, is_all_day, is_done }: TaskContent, known: EventLength): TaskEvent {
  const days = known.is_all_day && known.length_ms ? known.length_ms : DAY_MS;
  const end = is_all_day ? new Date(due_at!.getTime() + days) : (ends_at ?? new Date(due_at!.getTime() + LENGTH_MS));
  const time = (date: Date) =>
    is_all_day ? { date: date.toISOString().slice(0, 10), dateTime: null } : { date: null, dateTime: date.toISOString() };
  return {
    summary: (is_done ? DONE : '') + title,
    description: htmlOf(notes ?? ''),
    start: time(due_at!),
    end: time(end),
    status: 'confirmed',
    colorId: color ? String(TASK_COLORS.indexOf(color) + 1) : null,
  };
}

/** What only a new event gets, so that the user can change it at Google. */
export const newTaskEvent = (task: TaskContent, known: EventLength, origin: string): NewTaskEvent => ({
  ...taskEvent(task, known),
  source: { title: 'Hala CRM', url: `${origin}/tasks` },
  // Ten minutes before a whole day would be late in the evening before.
  reminders: { useDefault: false, overrides: task.is_all_day ? [] : [{ method: 'popup', minutes: REMIND_MINUTES }] },
  visibility: 'private',
});
