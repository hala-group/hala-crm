import type { Task } from '../api/tasks.api';
import { formatArabicDate, formatArabicTime, getLocalDateKey } from './format.ts';

type Due = Pick<Task, 'due_at' | 'is_all_day'>;
export type TaskGroup = 'late' | 'today' | 'later' | 'none';

export const TASK_GROUPS: { id: TaskGroup; label: string }[] = [
  { id: 'late', label: 'متأخرة' },
  { id: 'today', label: 'اليوم' },
  { id: 'later', label: 'قادمة' },
  { id: 'none', label: 'بدون موعد' },
];

/** Tells the menu that the number of due tasks may have changed. */
export const TASKS_CHANGED_EVENT = 'hala:tasks-changed';

/** A whole day is the same date everywhere; a time falls on the date that the reader's clock shows. */
const dayOf = ({ due_at, is_all_day }: Due) => (is_all_day ? due_at!.slice(0, 10) : getLocalDateKey(due_at));

export function taskGroup(task: Due, now = new Date()): TaskGroup {
  if (!task.due_at) return 'none';
  const [day, today] = [dayOf(task), getLocalDateKey(now)];
  if (day < today || (!task.is_all_day && new Date(task.due_at) < now)) return 'late';
  return day === today ? 'today' : 'later';
}

/** Tasks that are late or for today. */
export const countDueTasks = (tasks: Due[], now = new Date()): number =>
  tasks.filter((task) => ['late', 'today'].includes(taskGroup(task, now))).length;

export function dueLabel(task: Due, now = new Date()): string {
  if (!task.due_at) return '';
  const day = dayOf(task);
  const [year, month, date] = day.split('-').map(Number);
  const dayFromNow = (days: number) => getLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  const name = day === dayFromNow(0) ? 'اليوم' : day === dayFromNow(1) ? 'غداً' : day === dayFromNow(-1) ? 'أمس' : formatArabicDate(new Date(year, month - 1, date));
  return task.is_all_day ? name : `${name} · ${formatArabicTime(task.due_at)}`;
}

/** The due time as the fields of the form have it: a date for a whole day, otherwise a local time. */
export function dueToField({ due_at, is_all_day }: Due): string {
  if (!due_at) return '';
  if (is_all_day) return due_at.slice(0, 10);
  const date = new Date(due_at);
  return `${getLocalDateKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export const dueFromField = (value: string, isAllDay: boolean): string | null =>
  !value ? null : isAllDay ? value.slice(0, 10) : new Date(value).toISOString();
