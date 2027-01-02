import type { Task, TaskColor, TaskValues } from '../api/tasks.api';
import { formatArabicDate, formatArabicTime, getLocalDateKey } from './format.ts';

type Due = Pick<Task, 'due_at' | 'ends_at' | 'is_all_day'>;
export type TaskGroup = 'late' | 'today' | 'later' | 'none';

export const TASK_GROUPS: { id: TaskGroup; label: string }[] = [
  { id: 'late', label: 'متأخرة' },
  { id: 'today', label: 'اليوم' },
  { id: 'later', label: 'قادمة' },
  { id: 'none', label: 'بدون موعد' },
];

/** As Google Calendar shows them. */
export const TASK_COLORS: { id: TaskColor; label: string; hex: string }[] = [
  { id: 'tomato', label: 'أحمر', hex: '#d50000' },
  { id: 'flamingo', label: 'وردي', hex: '#e67c73' },
  { id: 'tangerine', label: 'برتقالي', hex: '#f4511e' },
  { id: 'banana', label: 'أصفر', hex: '#f6bf26' },
  { id: 'sage', label: 'أخضر فاتح', hex: '#33b679' },
  { id: 'basil', label: 'أخضر', hex: '#0b8043' },
  { id: 'peacock', label: 'أزرق سماوي', hex: '#039be5' },
  { id: 'blueberry', label: 'أزرق', hex: '#3f51b5' },
  { id: 'lavender', label: 'بنفسجي فاتح', hex: '#7986cb' },
  { id: 'grape', label: 'بنفسجي', hex: '#8e24aa' },
  { id: 'graphite', label: 'رمادي', hex: '#616161' },
];
export const colorHex = (color: TaskColor | null): string | undefined => TASK_COLORS.find(({ id }) => id === color)?.hex;

/** Tells the menu that the number of due tasks may have changed. */
export const TASKS_CHANGED_EVENT = 'hala:tasks-changed';

/** A whole day is the same date everywhere; a time falls on the date that the reader's clock shows. */
const dayOf = ({ due_at, is_all_day }: Due) => (is_all_day ? due_at!.slice(0, 10) : getLocalDateKey(due_at));

export function taskGroup(task: Due, now = new Date()): TaskGroup {
  if (!task.due_at) return 'none';
  const [day, today] = [dayOf(task), getLocalDateKey(now)];
  // One with an end is late only after it, and belongs to today while it goes on.
  if (task.is_all_day ? day < today : new Date(task.ends_at ?? task.due_at) < now) return 'late';
  return day <= today ? 'today' : 'later';
}

/** Tasks that are late or for today. */
export const countDueTasks = (tasks: Due[], now = new Date()): number =>
  tasks.filter((task) => ['late', 'today'].includes(taskGroup(task, now))).length;

const dateOf = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
};
const shift = (day: string, days: number) => {
  const date = dateOf(day);
  date.setDate(date.getDate() + days);
  return getLocalDateKey(date);
};

export function dayLabel(task: Due, now = new Date()): string {
  if (!task.due_at) return '';
  const [day, today] = [dayOf(task), getLocalDateKey(now)];
  return day === today ? 'اليوم' : day === shift(today, 1) ? 'غداً' : day === shift(today, -1) ? 'أمس' : formatArabicDate(dateOf(day));
}

/** Such as "4:00 م – 5:00 م". An end on another day comes with its date. */
export function timeLabel({ due_at, ends_at, is_all_day }: Due): string {
  if (!due_at) return '';
  if (is_all_day) return 'طوال اليوم';
  const start = formatArabicTime(due_at);
  if (!ends_at) return start;
  const day = getLocalDateKey(ends_at);
  return `${start} – ${formatArabicTime(ends_at)}${day === getLocalDateKey(due_at) ? '' : ` (${formatArabicDate(dateOf(day))})`}`;
}

/** The time of a task as the form has it, in local time. Without a day there is no time. */
export interface TaskSlot {
  day: string;
  from: string;
  /** Empty without an end. */
  to: string;
  /** How many days after `day` the end is. */
  days: number;
}

const clock = (value: string) => {
  const date = new Date(value);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const DAY = 1440;

export function slotOf({ due_at, ends_at, is_all_day }: Due): TaskSlot {
  const empty = { day: '', from: '', to: '', days: 0 };
  if (!due_at) return empty;
  if (is_all_day) return { ...empty, day: due_at.slice(0, 10) };
  const day = getLocalDateKey(due_at);
  if (!ends_at) return { ...empty, day, from: clock(due_at) };
  const days = Math.round((dateOf(getLocalDateKey(ends_at)).getTime() - dateOf(day).getTime()) / (DAY * 60_000));
  return { day, from: clock(due_at), to: clock(ends_at), days };
}

/** The end moves along with the start. */
export function withStart(slot: TaskSlot, from: string): TaskSlot {
  if (!from || !slot.from || !slot.to) return { ...slot, from };
  const end = minutesOf(from) + slot.days * DAY + minutesOf(slot.to) - minutesOf(slot.from);
  const time = end % DAY;
  return { ...slot, from, days: Math.floor(end / DAY), to: `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(time % 60).padStart(2, '0')}` };
}

/** An end that is not after the start is on the next day. */
export const withEnd = (slot: TaskSlot, to: string): TaskSlot => ({ ...slot, to, days: to && to <= slot.from ? 1 : 0 });

/** The day on which a task ends, when it is not the one on which it starts. */
export const endDayLabel = ({ day, to, days }: TaskSlot): string => (day && to && days ? formatArabicDate(dateOf(shift(day, days))) : '');

export function valuesOf(slot: TaskSlot, isAllDay: boolean): Pick<TaskValues, 'due_at' | 'ends_at' | 'is_all_day'> {
  const { day, from, to, days } = slot;
  if (!day) return { due_at: null, ends_at: null, is_all_day: false };
  if (isAllDay) return { due_at: day, ends_at: null, is_all_day: true };
  const at = (date: string, time: string) => new Date(`${date}T${time}`).toISOString();
  return { due_at: at(day, from), ends_at: to ? at(shift(day, days), to) : null, is_all_day: false };
}
