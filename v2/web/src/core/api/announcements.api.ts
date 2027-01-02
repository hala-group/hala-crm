import type { Audience } from '../utils/audience';
import { apiRequest } from './client';

export interface Announcement {
  id: string;
  title: string;
  text: string;
  created_at: string;
  expires_at: string | null;
  author_name: string | null;
}

export interface CurrentAnnouncement extends Announcement {
  is_read: boolean;
}

/** What administrators see. */
export interface ManagedAnnouncement extends Announcement, Audience {
  recipients: { id: string; name: string; read_at: string | null }[];
}

export type AnnouncementInput = Pick<Announcement, 'title' | 'text' | 'expires_at'> & Audience;

export const getCurrentAnnouncements = () => apiRequest<CurrentAnnouncement[]>('/announcements/current');
export const readAnnouncement = (id: string) => apiRequest<unknown>(`/announcements/${id}/read`, { method: 'POST' });
export const getAnnouncements = () => apiRequest<ManagedAnnouncement[]>('/announcements');
export const saveAnnouncement = (id: string | null, values: AnnouncementInput) =>
  apiRequest<{ id: string }>(id ? `/announcements/${id}` : '/announcements', { method: id ? 'PUT' : 'POST', body: JSON.stringify(values) });
export const deleteAnnouncement = (id: string) => apiRequest<unknown>(`/announcements/${id}`, { method: 'DELETE' });

/** Sent in the window when announcements were read or changed here. */
export const ANNOUNCEMENTS_CHANGED_EVENT = 'hala:announcements-changed';
