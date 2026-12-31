import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { CalendarProblem } from './entities/google-calendar.entities';

/** Lets the CRM make calendars of its own and work in those only. It does not show it the others. */
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const TIMEOUT_MS = 15_000;
const TOKEN_MARGIN_MS = 5 * 60_000;

/**
 * `missing`: the calendar or event is not there. `exists`: an event with this ID is. `expired`: the access token ended
 * before its time; the next one may still work.
 */
export class GoogleError extends Error {
  constructor(readonly kind: CalendarProblem | 'missing' | 'exists' | 'expired', readonly detail: string) {
    super(`Google: ${kind} (${detail})`);
  }
}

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
}
export type NewTaskEvent = TaskEvent & Pick<CalendarEvent, 'source' | 'reminders' | 'visibility'>;

const given = (values: object) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));

/** The requests to Google. Nothing outside this class knows its addresses. */
@Injectable()
export class GoogleCalendarClient {
  protected authUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
  protected tokenUrl = 'https://oauth2.googleapis.com/token';
  protected revokeUrl = 'https://oauth2.googleapis.com/revoke';
  protected apiUrl = 'https://www.googleapis.com/calendar/v3';

  private readonly tokens = new Map<string, { access: string; until: number }>();

  constructor(private readonly config: ConfigService) {}

  private get client() {
    return {
      client_id: this.config.get<string>('GOOGLE_CLIENT_ID')?.trim() ?? '',
      client_secret: this.config.get<string>('GOOGLE_CLIENT_SECRET')?.trim() ?? '',
    };
  }

  get isConfigured(): boolean {
    return Boolean(this.client.client_id && this.client.client_secret);
  }

  /** The page on which the user allows the access. `prompt=consent` makes Google send a lasting token every time. */
  consentUrl(redirect_uri: string, state: string): string {
    const query = new URLSearchParams({
      client_id: this.client.client_id, redirect_uri, state, response_type: 'code', access_type: 'offline',
      prompt: 'consent select_account', scope: `openid email ${CALENDAR_SCOPE}`,
    });
    return `${this.authUrl}?${query}`;
  }

  async exchange(code: string, redirect_uri: string): Promise<{ refreshToken?: string; email: string; isAllowed: boolean }> {
    const answer = await this.token({ grant_type: 'authorization_code', code, redirect_uri });
    // Google sent this itself over TLS, so the signature needs no check.
    const claims = JSON.parse(Buffer.from(String(answer.id_token ?? '').split('.')[1] ?? '', 'base64url').toString() || '{}');
    return {
      refreshToken: answer.refresh_token,
      email: String(claims.email ?? ''),
      // On Google's page, the user can untick single permissions.
      isAllowed: String(answer.scope ?? '').split(' ').includes(CALENDAR_SCOPE),
    };
  }

  /** Google gives a token for an hour. It is used again until shortly before that. */
  async accessToken(refresh_token: string): Promise<string> {
    const known = this.tokens.get(refresh_token);
    if (known && known.until > Date.now()) return known.access;
    return this.freshToken(refresh_token);
  }

  /** Also tells whether the user still allows the access. */
  async freshToken(refresh_token: string): Promise<string> {
    this.tokens.delete(refresh_token);
    const { access_token, expires_in } = await this.token({ grant_type: 'refresh_token', refresh_token });
    this.tokens.set(refresh_token, { access: access_token, until: Date.now() + (Number(expires_in) || 0) * 1000 - TOKEN_MARGIN_MS });
    return access_token;
  }

  async revoke(token: string): Promise<void> {
    this.tokens.delete(token);
    await this.send(this.revokeUrl, { method: 'POST', body: new URLSearchParams({ token }) });
  }

  async createCalendar(access: string, summary: string, timeZone: string): Promise<string> {
    return (await this.call(access, 'POST', '/calendars', { summary, timeZone })).id;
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
    const { start, end } = event;
    return this.call(access, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, {
      id, ...event, start: given(start), end: given(end),
    });
  }

  /** Leaves alone what else the user added to the event, such as a place or guests. */
  async patchTask(access: string, calendarId: string, id: string, event: TaskEvent): Promise<GoogleEvent> {
    return this.call(access, 'PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(id)}`, event);
  }

  async deleteEvent(access: string, calendarId: string, id: string): Promise<void> {
    await this.call(access, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${id}`);
  }

  private async token(values: Record<string, string>): Promise<any> {
    const { ok, status, body } = await this.send(this.tokenUrl, {
      method: 'POST', body: new URLSearchParams({ ...this.client, ...values }),
    });
    if (ok) return body;
    const reason = typeof body?.error === 'string' ? body.error : '';
    if (reason === 'invalid_grant') throw new GoogleError('access', reason);
    const isSetup = ['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch'].includes(reason);
    throw new GoogleError(isSetup ? 'setup' : 'connection', reason || String(status));
  }

  private async call(access: string, method: string, path: string, content?: object): Promise<any> {
    const { ok, status, body } = await this.send(this.apiUrl + path, {
      method,
      headers: { authorization: `Bearer ${access}`, ...(content ? { 'content-type': 'application/json' } : {}) },
      body: content && JSON.stringify(content),
    });
    if (ok) return body;
    const reason = String(body?.error?.errors?.[0]?.reason ?? '');
    const detail = `${status} ${reason}`.trim();
    if (status === 401) throw new GoogleError('expired', detail);
    if (status === 404 || status === 410) throw new GoogleError('missing', detail);
    if (status === 409) throw new GoogleError('exists', detail);
    if (reason === 'accessNotConfigured') throw new GoogleError('setup', detail);
    if (reason === 'insufficientPermissions') throw new GoogleError('access', detail);
    throw new GoogleError('connection', detail);
  }

  private async send(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; body: any }> {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await response.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        // Not every error comes as JSON; its status is enough.
      }
      return { ok: response.ok, status: response.status, body };
    } catch (error) {
      throw new GoogleError('connection', error instanceof Error ? error.name : 'no answer');
    }
  }
}
