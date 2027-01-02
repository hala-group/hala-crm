import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConfigService } from '@nestjs/config';
import { GoogleCalendarClient } from '../../src/modules/calendar/google-calendar.client';

const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

interface StoredEvent {
  summary: string;
  description: string;
  start: { date?: string; dateTime?: string };
  end: { date?: string; dateTime?: string };
  status: string;
  updated: string;
  /** Which change of the calendar this was. */
  change: number;
  [field: string]: unknown;
}

const bodyOf = async (request: IncomingMessage) => {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text;
};

/** Behaves like the parts of Google that the CRM uses. The code of a sign-in is the e-mail address of the account. */
export async function googleServer() {
  const state = {
    calendars: new Map<string, { owner: string; summary: string; timeZone: string; events: Map<string, StoredEvent> }>(),
    /** Older sync tokens are no longer known. */
    forgotten: 0,
    revoked: new Set<string>(),
    requests: [] as string[],
    /** Leaves out the calendar from what the user allowed. */
    withoutCalendar: false,
    /** Answers the next requests to the calendar with this, after doing what they ask when `after` is set. */
    fail: null as { status: number; reason: string; after?: boolean; match?: string } | null,
  };
  let count = 0;
  let changes = 0;
  const store = (events: Map<string, StoredEvent>, id: string, event: object) => {
    const kept = Object.fromEntries(Object.entries(event).map(([key, value]) => [
      key, value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, part]) => part !== null)) : value,
    ]));
    events.set(id, { status: 'confirmed', updated: new Date().toISOString(), ...kept, id, change: ++changes } as unknown as StoredEvent);
    return events.get(id)!;
  };

  const handle = (method: string, path: string, account: string, body: any): [number, object?] => {
    if (method === 'POST' && path === '/calendars') {
      const id = `calendar${++count}@group.calendar.google.com`;
      state.calendars.set(id, { owner: account, summary: body.summary, timeZone: body.timeZone, events: new Map() });
      return [200, { id }];
    }
    const [address, search] = path.split('?');
    const [, , calendarId, , eventId] = address.split('/').map(decodeURIComponent);
    const calendar = state.calendars.get(calendarId);
    if (!calendar || calendar.owner !== account) return [404];
    if (!path.includes('/events')) {
      if (method === 'PATCH') {
        Object.assign(calendar, body);
        return [200, { id: calendarId }];
      }
      state.calendars.delete(calendarId);
      return [204];
    }
    if (method === 'GET') {
      // Two events a page.
      const query = new URLSearchParams(search);
      const since = Number(query.get('syncToken') ?? 0);
      if (query.has('syncToken') && since < state.forgotten) return [410];
      const from = Number(query.get('pageToken') ?? since);
      const all = [...calendar.events.values()].filter(({ change }) => change > from).sort((a, b) => a.change - b.change);
      const items = all.slice(0, 2);
      return [200, { items, ...(all.length > 2 ? { nextPageToken: String(items[1].change) } : { nextSyncToken: String(changes) }) }];
    }
    if (method === 'POST') {
      if (!/^[a-v0-9]{5,1024}$/.test(body.id)) return [400];
      if (calendar.events.has(body.id)) return [409];
      return [200, store(calendar.events, body.id, body)];
    }
    const event = calendar.events.get(eventId);
    if (!event || (event.status === 'cancelled' && method !== 'PATCH')) return [event ? 410 : 404];
    if (method === 'DELETE') {
      store(calendar.events, eventId, { status: 'cancelled' });
      return [204];
    }
    if (method === 'PUT') return [200, store(calendar.events, eventId, body)];
    const merged = { ...event, ...body, updated: new Date().toISOString() };
    for (const side of ['start', 'end']) if (body[side]) merged[side] = { ...(event[side] as object), ...body[side] };
    return [200, store(calendar.events, eventId, merged)];
  };

  const server = createServer((request, response) => {
    void bodyOf(request).then((text) => {
      const answer = (status: number, content?: object) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(content ? JSON.stringify(content) : undefined);
      const { method = '', url = '' } = request;
      state.requests.push(`${method} ${url}`);
      if (url === '/token') {
        const values = new URLSearchParams(text);
        if (values.get('client_secret') !== 'google-secret') return answer(401, { error: 'invalid_client' });
        const account = values.get('code') ?? values.get('refresh_token')!.replace(/^refresh-/, '');
        if (values.has('refresh_token')) {
          if (state.revoked.has(account)) return answer(400, { error: 'invalid_grant' });
          return answer(200, { access_token: `access-${account}`, expires_in: 3600 });
        }
        state.revoked.delete(account);
        return answer(200, {
          access_token: `access-${account}`, refresh_token: `refresh-${account}`,
          scope: `openid email${state.withoutCalendar ? '' : ` ${SCOPE}`}`,
          id_token: `x.${Buffer.from(JSON.stringify({ email: account })).toString('base64url')}.x`,
        });
      }
      if (url === '/revoke') {
        state.revoked.add(new URLSearchParams(text).get('token')!.replace(/^refresh-/, ''));
        return answer(200, {});
      }
      if (state.revoked.has(String(request.headers.authorization).replace('Bearer access-', ''))) return answer(401);
      const failure = state.fail && `${method} ${url}`.includes(state.fail.match ?? '') ? state.fail : null;
      if (failure) state.fail = null;
      const run = () => handle(method, url, String(request.headers.authorization).replace('Bearer access-', ''), text ? JSON.parse(text) : null);
      if (!failure) return answer(...run());
      if (failure.after) run();
      return answer(failure.status, { error: { code: failure.status, errors: [{ reason: failure.reason }] } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    state,
    url,
    /** The events of an account, as `summary @ time`. */
    eventsOf: (account: string) =>
      [...state.calendars.values()].filter(({ owner }) => owner === account)
        .flatMap(({ events }) => [...events.values()]).filter(({ status }) => status !== 'cancelled')
        .map(({ summary, start }) => `${summary} @ ${start.dateTime ?? start.date}`).sort(),
    /** What the user of the account does in the calendar with this name. Null deletes the event. */
    write: (account: string, name: string, id: string, event: Partial<StoredEvent> | null) => {
      const calendar = [...state.calendars.values()].find(({ owner, summary }) => owner === account && summary === name)!;
      return store(calendar.events, id, event ? { ...calendar.events.get(id), updated: new Date().toISOString(), ...event } : { status: 'cancelled' });
    },
    eventNamed: (summary: string) =>
      [...state.calendars.values()].flatMap(({ events }) => [...events.values()]).find((event) => event.summary === summary && event.status !== 'cancelled'),
    client: (config: ConfigService): GoogleCalendarClient =>
      new (class extends GoogleCalendarClient {
        protected override tokenUrl = `${url}/token`;
        protected override revokeUrl = `${url}/revoke`;
        protected override apiUrl = url;
      })(config),
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}
