import type { Audience } from '../utils/audience';
import { apiRequest } from './client';

/** A sign-in without its password. The rest is only sent to administrators. */
export interface SharedPassword extends Partial<Audience> {
  id: string;
  name: string;
  url: string | null;
  username: string | null;
  has_notes: boolean;
  changed_at: string;
  /** Employees who saw the password and may no longer open it. */
  known_by?: string[];
}

export interface PasswordInput extends Audience {
  name: string;
  url: string | null;
  username: string | null;
  /** Left out when it stays as it is. */
  password?: string;
  notes?: string | null;
}

export const getPasswords = () => apiRequest<SharedPassword[]>('/passwords');
/** Every call is written to the log of the company. */
export const revealPassword = (id: string) =>
  apiRequest<{ password: string; notes: string | null }>(`/passwords/${id}/reveal`, { method: 'POST' });
export const savePassword = (id: string | null, values: PasswordInput) =>
  apiRequest<{ id: string }>(id ? `/passwords/${id}` : '/passwords', { method: id ? 'PUT' : 'POST', body: JSON.stringify(values) });
export const deletePassword = (id: string) => apiRequest<unknown>(`/passwords/${id}`, { method: 'DELETE' });
