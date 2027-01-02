import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { GoogleClient, GoogleError } from '../../common/google/google-client';

/** Lets the CRM make calendars of its own and work in those only. It does not show it the others. */
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

export interface CalendarEvent {
  summary: string;
  description: string;
  start: { dateTime: string };
  end: { dateTime: string };
  source: { title: string; url: string };
  reminders: { useDefault: false; overrides: { method: 'popup'; minutes: number }[] };
  visibility: 'private';
  status: 'confirmed';
}

/** Google allows an event to be made with an ID of one's own. */
export const newEventId = () => randomUUID().replaceAll('-', '');

/** An event as Google sends it. A deleted one has little more than `id` and `status`. */
export interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  updated?: string;
  colorId?: string | null;
  recurrence?: string[];
  recurringEventId?: string;
}

export interface TaskEvent {
  summary: string;
  description: string;
  /** Null takes the other kind of date away from an event that had it. */
  start: { date: string | null; dateTime: string | null };
  end: { date: string | null; dateTime: string | null };
  status: 'confirmed';
  /** Null for the color of the calendar. */
  colorId: string | null;
}
export type NewTaskEvent = TaskEvent & Pick<CalendarEvent, 'source' | 'reminders' | 'visibility'>;

const given = (values: object) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));

/** The requests to Google. Nothing outside this class knows its addresses. */
@Injectable()
export class GoogleCalendarClient extends GoogleClient {
  protected apiUrl = 'https://www.googleapis.com/calendar/v3';

  constructor(config: ConfigService) {
    super(config, { id: 'GOOGLE_CLIENT_ID', secret: 'GOOGLE_CLIENT_SECRET', scope: CALENDAR_SCOPE });
  }

  async createCalendar(access: string, summary: string, timeZone: string): Promise<string> {
    return (await this.call(access, 'POST', '/calendars', { summary, timeZone })).id;
  }

  async renameCalendar(access: string, calendarId: string, summary: string): Promise<void> {
    await this.call(access, 'PATCH', `/calendars/${encodeURIComponent(calendarId)}`, { summary });
  }

  async deleteCalendar(access: string, calendarId: string): Promise<void> {
    await this.call(access, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}`);
  }

  async insertEvent(access: string, calendarId: string, id: string, event: CalendarEvent): Promise<void> {
    await this.call(access, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, { id, ...event });
  }

  async updateEvent(access: string, calendarId: string, id: string, event: CalendarEvent): Promise<void> {
    await this.call(access, 'PUT', `/calendars/${encodeURIComponent(calendarId)}/events/${id}`, event);
  }

  /**
   * What changed since `syncToken`, or everything without one. `isFull` when Google no longer knows the token and sent
   * everything instead.
   */
  async changedEvents(access: string, calendarId: string, syncToken: string | null): Promise<{ events: GoogleEvent[]; syncToken: string; isFull: boolean }> {
    const events: GoogleEvent[] = [];
    let pageToken: string | undefined;
    for (;;) {
      const query = new URLSearchParams({
        maxResults: '250', showDeleted: 'true', ...(syncToken ? { syncToken } : {}), ...(pageToken ? { pageToken } : {}),
      });
      let page: { items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string };
      try {
        page = await this.call(access, 'GET', `/calendars/${encodeURIComponent(calendarId)}/events?${query}`);
      } catch (error) {
        if (syncToken && error instanceof GoogleError && error.detail.startsWith('410')) return this.changedEvents(access, calendarId, null);
        throw error;
      }
      events.push(...(page.items ?? []));
      if (page.nextSyncToken) return { events, syncToken: page.nextSyncToken, isFull: !syncToken };
      if (!page.nextPageToken) throw new GoogleError('connection', 'the list has no end');
      pageToken = page.nextPageToken;
    }
  }

  async insertTask(access: string, calendarId: string, id: string, event: NewTaskEvent): Promise<GoogleEvent> {
    const { start, end, ...rest } = event;
    return this.call(access, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, {
      id, ...given(rest), start: given(start), end: given(end),
    });
  }

  /** Leaves alone what else the user added to the event, such as a place or guests. */
  async patchTask(access: string, calendarId: string, id: string, event: TaskEvent): Promise<GoogleEvent> {
    return this.call(access, 'PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`, event);
  }

  async deleteEvent(access: string, calendarId: string, id: string): Promise<void> {
    await this.call(access, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${id}`);
  }
}
