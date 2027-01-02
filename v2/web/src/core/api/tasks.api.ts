import { apiRequest } from './client';

/** The colors of events in Google Calendar. */
export type TaskColor =
  | 'lavender' | 'sage' | 'grape' | 'flamingo' | 'banana' | 'tangerine' | 'peacock' | 'graphite' | 'blueberry' | 'basil' | 'tomato';

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  /** When it starts. For a whole day, midnight UTC of that date. */
  due_at: string | null;
  /** Null without an end, and for a whole day. */
  ends_at: string | null;
  color: TaskColor | null;
  is_all_day: boolean;
  is_done: boolean;
  done_at: string | null;
  is_from_google: boolean;
  user_id: string;
  user_name: string | null;
  /** Who gave it, when that is not the employee. */
  given_by: string | null;
  can_edit: boolean;
}

export type TaskView = 'mine' | 'given';
export type TaskStatus = 'open' | 'done';

export interface TaskValues {
  title: string;
  notes: string | null;
  /** A date alone for a whole day. */
  due_at: string | null;
  ends_at: string | null;
  color: TaskColor | null;
  is_all_day: boolean;
  user_id: string;
}

export const getTasks = (view: TaskView, status: TaskStatus) => apiRequest<Task[]>('/tasks', { method: 'GET', params: { view, status } });

export const createTask = (values: TaskValues) => apiRequest<Task>('/tasks', { method: 'POST', body: JSON.stringify(values) });

export const updateTask = (id: string, values: Partial<TaskValues> & { is_done?: boolean }) =>
  apiRequest<Task>(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(values) });

export const deleteTask = (id: string) => apiRequest<{ deleted: true }>(`/tasks/${id}`, { method: 'DELETE' });
