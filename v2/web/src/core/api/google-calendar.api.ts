import { apiRequest } from './client';

export type CalendarProblem = 'access' | 'setup' | 'connection';

export interface GoogleCalendarStatus {
  /** Whether the server is set up for Google. */
  is_available: boolean;
  connection: { google_email: string; problem: CalendarProblem | null; synced_at: string | null } | null;
}

const PATH = '/calendar/google';

export const getGoogleCalendar = () => apiRequest<GoogleCalendarStatus>(PATH);

/** The address of the Google page on which the user allows the access. */
export const startGoogleCalendar = () =>
  apiRequest<{ url: string }>(`${PATH}/start`, { method: 'POST', body: JSON.stringify({ origin: window.location.origin }) });

export const finishGoogleCalendar = (code: string, state: string) =>
  apiRequest<GoogleCalendarStatus>(`${PATH}/finish`, { method: 'POST', body: JSON.stringify({ code, state }) });

export const disconnectGoogleCalendar = () => apiRequest<{ calendar_removed: boolean }>(PATH, { method: 'DELETE' });
