import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import { googleServer } from '../../../test/support/google';
import { runAsSystem, runAsTenant } from '../../database';
import type { AuditLogService } from '../audit-log/audit-log.service';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import type { SessionUser } from '../session/session.service';
import { Task } from '../tasks/entities/task.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { CALENDAR_NAME, CalendarSyncService } from './calendar-sync.service';
import { GoogleCalendarConnection, GoogleCalendarEvent, GoogleTaskEvent } from './entities/google-calendar.entities';
import { GoogleCalendarService } from './google-calendar.service';
import { hashOf } from './task-event';
import { TASKS_CALENDAR_NAME, TaskSyncService } from './task-sync.service';

const ORIGIN = 'http://localhost:4300';
const ACCOUNT = 'sara@gmail.test';
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR);

describe('Google Calendar', () => {
  let db: TestDatabase;
  let google: Awaited<ReturnType<typeof googleServer>>;
  let service: GoogleCalendarService;
  let sync: CalendarSyncService;
  let settings: Record<string, string | undefined>;
  let logged: string[];
  let tenant_id: string;
  let sara: User;

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  beforeEach(async () => {
    google = await googleServer();
    settings = {
      GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret', WHATSAPP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    };
    logged = [];
    ({ service, sync } = program());
    tenant_id = (await db.tenant({ timezone: 'Europe/Istanbul' })).id;
    sara = await db.user(tenant_id, { role: UserRole.ADMIN });
  });
  afterEach(async () => {
    await google.close();
    await runAsSystem(async () => await db.repository(GoogleCalendarConnection).model.deleteMany({}));
    await runAsSystem(async () => await db.repository(GoogleCalendarEvent).model.deleteMany({}));
  });
  afterAll(() => db?.close());

  /** The services as one running API has them. */
  const program = () => {
    const config = { get: (name: string) => settings[name] } as unknown as ConfigService;
    const auditLog = { log: async (_: string, { description }: { description: string }) => void logged.push(description) } as unknown as AuditLogService;
    const client = google.client(config);
    const connections = db.repository(GoogleCalendarConnection);
    const sync = new CalendarSyncService(
      connections, db.repository(GoogleCalendarEvent), db.repository(Lead), db.repository(User), db.repository(Tenant), db.domains, client,
      new TaskSyncService(connections, db.repository(GoogleTaskEvent), db.repository(Task), client), auditLog, config,
    );
    return { sync, service: new GoogleCalendarService(connections, client, sync, auditLog, config) };
  };

  const session = (user: User) => ({ id: user.id, tenant_id }) as SessionUser;
  const as = <R>(work: () => R) => runAsTenant(tenant_id, work);
  const stateFor = (user: User) => new URL(service.start(session(user), ORIGIN).url).searchParams.get('state')!;
  const connection = (user = sara) => as(() => db.repository(GoogleCalendarConnection).findOne({ where: { tenant_id, user_id: user.id } }));
  /** Connects, and waits for the first round, which starts by itself. */
  const connect = async (user = sara, account = ACCOUNT) => {
    const status = await as(() => service.finish(tenant_id, session(user), account, stateFor(user)));
    await vi.waitFor(async () => expect(await connection(user)).toMatchObject({ lease_until: null, synced_at: expect.any(Date) }), 15_000);
    return status;
  };
  const lead = async (name: string, values: Partial<Lead> = {}, phone?: string) => {
    const customer = await db.customer(tenant_id, { name, ...(phone ? { phone } : {}) });
    return db.lead(tenant_id, customer.id, { assigned_to: sara.id, follow_up_at: at(5), ...values });
  };
  const change = (id: string, values: Partial<Lead>) => as(() => db.repository(Lead).update({ id, tenant_id }, values));
  const events = (account = ACCOUNT) => google.eventsOf(account);
  const names = () => events().map((event) => event.split(' @ ')[0]);

  it('asks Google only for a calendar of its own, and sends the user back to the interface', () => {
    const url = new URL(service.start(session(sara), ORIGIN).url);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'google-id', redirect_uri: `${ORIGIN}/calendar/google`, access_type: 'offline',
      scope: 'openid email https://www.googleapis.com/auth/calendar.app.created',
    });
    expect(url.href).not.toContain('google-secret');
    expect(() => service.start(session(sara), 'https://elsewhere.test')).toThrow('غير مسموح');
  });

  it('shows the open follow-ups of the employee, without phone numbers', async () => {
    const time = at(5);
    const own = await lead('لينا <b>', { follow_up_at: time, reminder_note: 'السعر & الموعد' });
    await lead('+90 532 111 2233', {}, '+905321112233');
    await lead('late', { follow_up_at: at(-2) });
    await lead('closed', { stage: LeadStage.CLOSED });
    await lead('without', { follow_up_at: null });
    await lead('of a colleague', { assigned_to: (await db.user(tenant_id)).id });
    const other = await db.domain(tenant_id);
    await db.lead(tenant_id, (await db.customer(tenant_id, { name: 'other domain' })).id, { domain_id: other.id, assigned_to: sara.id, follow_up_at: at(5) });

    expect(await connect()).toEqual({ is_available: true, connection: { google_email: ACCOUNT, problem: null, synced_at: null } });
    expect(names().toSorted()).toEqual(['متابعة: other domain', 'متابعة: لينا <b>', 'متابعة: عميل ينتهي رقمه بـ 2233'].toSorted());
    expect(events()).toContain(`متابعة: لينا <b> @ ${time.toISOString()}`);
    const [calendar] = [...google.state.calendars.values()];
    expect(calendar).toMatchObject({ summary: CALENDAR_NAME, timeZone: 'Europe/Istanbul' });
    const event = [...calendar.events.values()].find(({ summary }) => summary.includes('لينا'))!;
    expect(event.description).toContain('السعر &amp; الموعد');
    expect(event.description).toContain(`${ORIGIN}/leads?leadId=${own.id}`);
    expect(event).toMatchObject({ visibility: 'private', reminders: { overrides: [{ method: 'popup', minutes: 10 }] } });
    expect(JSON.stringify([...calendar.events.values()])).not.toMatch(/5321112233|313555/);

    const stored = (await connection())!;
    expect(stored.refresh_token).not.toContain('refresh');
    expect(JSON.stringify(await as(() => service.status(tenant_id, sara.id)))).not.toContain('token');
  });

  it('follows every change, and only asks for changes when there is none', async () => {
    const [moved, done, given] = [await lead('moved'), await lead('done'), await lead('given')];
    const [closed, deleted] = [await lead('closed'), await lead('deleted')];
    await connect();
    expect(names()).toHaveLength(5);
    const before = google.state.requests.length;
    await sync.sync();
    expect(google.state.requests.slice(before)).toEqual([expect.stringMatching(/^GET .*syncToken=/)]);

    const time = at(30);
    const omar = await db.user(tenant_id, { role: UserRole.ADMIN });
    await change(moved.id, { follow_up_at: time });
    await change(done.id, { follow_up_at: null });
    await change(given.id, { assigned_to: omar.id });
    await change(closed.id, { stage: LeadStage.CLOSED });
    await as(() => db.repository(Lead).delete({ id: deleted.id, tenant_id }));
    await sync.sync();
    expect(events()).toEqual([`متابعة: moved @ ${time.toISOString()}`]);
    await connect(omar, 'omar@gmail.test');
    expect(events('omar@gmail.test')).toEqual([`متابعة: given @ ${given.follow_up_at!.toISOString()}`]);

    // A follow-up that is now late stays until it is done, and can come back later.
    await change(moved.id, { follow_up_at: at(-1) });
    await change(done.id, { follow_up_at: at(3) });
    await sync.sync();
    expect(names()).toEqual(['متابعة: done', 'متابعة: moved']);
  });

  it('ends the connection of someone who is not an administrator, as soon as Google answers', async () => {
    const { id } = await lead('one');
    await connect();
    await as(() => db.repository(User).update({ id: sara.id, tenant_id }, { role: UserRole.SALES_REP }));
    google.state.fail = { status: 503, reason: 'backendError' };
    await sync.sync();
    expect(await connection()).toMatchObject({ problem: 'connection' });
    await sync.sync();
    expect(await connection()).toBeNull();
    expect(google.state.calendars.size).toBe(0);
    expect(google.state.revoked.size).toBe(1);
    expect(await as(() => db.repository(Lead).count({ where: { id, tenant_id } }))).toBe(1);
  });

  it('makes no event twice, and goes on after Google did not answer', async () => {
    await connect();
    await lead('one');
    google.state.fail = { status: 500, reason: 'backendError', after: true, match: 'POST' };
    await sync.sync();
    expect(await connection()).toMatchObject({ problem: 'connection', lease_until: null });
    expect(names()).toEqual(['متابعة: one']);
    await sync.sync();
    expect(names()).toEqual(['متابعة: one']);
    expect((await connection())!.problem).toBeNull();

    await lead('two');
    google.state.fail = { status: 403, reason: 'accessNotConfigured' };
    await sync.sync();
    expect((await connection())!.problem).toBe('setup');
    await Promise.all([sync.sync(), program().sync.sync(), sync.sync()]);
    expect(names()).toEqual(['متابعة: one', 'متابعة: two']);
  });

  it('repairs what was deleted in Google once it matters', async () => {
    const one = await lead('one');
    await connect();
    const [calendar] = [...google.state.calendars.values()];
    calendar.events.clear();
    await change(one.id, { follow_up_at: at(8) });
    await sync.sync();
    expect(names()).toEqual(['متابعة: one']);

    google.state.calendars.clear();
    await change(one.id, { follow_up_at: at(9) });
    await sync.sync();
    await sync.sync();
    expect(google.state.calendars.size).toBe(2);
    expect(names()).toEqual(['متابعة: one']);
  });

  it('renames calendars that have an earlier name once, and keeps what is in them', async () => {
    await lead('one');
    await connect();
    const calendars = [...google.state.calendars.values()];
    const summaries = () => calendars.map(({ summary }) => summary);
    const renames = () => google.state.requests.filter((request) => /^PATCH \/calendars\/[^/]+$/.test(request)).length;
    expect(summaries()).toEqual(['HG SOCIAL', 'HG TASK']);
    expect(renames()).toBe(0);

    // As a connection from before the names changed.
    calendars[0].summary = 'متابعات Hala';
    calendars[1].summary = 'مهام Hala';
    await as(() => db.repository(GoogleCalendarConnection).update({ tenant_id, user_id: sara.id }, { calendar_names: null }));
    google.state.fail = { status: 500, reason: 'backendError', match: 'PATCH' };
    await sync.sync();
    expect((await connection())!.problem).toBe('connection');
    await sync.sync();
    expect(summaries()).toEqual(['HG SOCIAL', 'HG TASK']);
    expect((await connection())!.problem).toBeNull();
    expect(google.state.calendars.size).toBe(2);
    expect(names()).toEqual(['متابعة: one']);

    // The employee's own name stays.
    calendars[1].summary = 'mine';
    const before = renames();
    await sync.sync();
    expect(renames()).toBe(before);
    expect(summaries()).toEqual(['HG SOCIAL', 'mine']);

    // One that the employee deleted does not stop the other.
    google.state.calendars.delete([...google.state.calendars.keys()][0]);
    await as(() => db.repository(GoogleCalendarConnection).update({ tenant_id, user_id: sara.id }, { calendar_names: null }));
    await sync.sync();
    expect(calendars[1].summary).toBe('HG TASK');
  });

  it('stops when the permission is gone, until the employee gives it again', async () => {
    await connect();
    google.state.revoked.add(ACCOUNT);
    await lead('one');
    await sync.sync();
    expect((await connection())!.problem).toBe('access');
    const before = google.state.requests.length;
    await sync.sync();
    expect(google.state.requests).toHaveLength(before);
    await as(() => service.finish(tenant_id, session(sara), ACCOUNT, stateFor(sara)));
    await vi.waitFor(() => expect(names()).toEqual(['متابعة: one']));
    expect(google.state.calendars.size).toBe(2);
    expect((await connection())!.problem).toBeNull();
  });

  it('stores nothing from a wrong or foreign return', async () => {
    const finish = (user: User, code: string, state: string) => as(() => service.finish(tenant_id, session(user), code, state));
    const omar = await db.user(tenant_id, { role: UserRole.ADMIN });
    await expect(finish(omar, ACCOUNT, stateFor(sara))).rejects.toThrow('مستخدم آخر');
    await expect(finish(sara, ACCOUNT, 'made up')).rejects.toThrow('غير صالح');
    const old = stateFor(sara);
    vi.spyOn(Date, 'now').mockReturnValueOnce(Date.now() + HOUR);
    await expect(finish(sara, ACCOUNT, old)).rejects.toThrow('انتهت مهلة');
    vi.restoreAllMocks();
    google.state.withoutCalendar = true;
    await expect(finish(sara, ACCOUNT, stateFor(sara))).rejects.toThrow('إذن التقويم');
    google.state.withoutCalendar = false;
    settings.GOOGLE_CLIENT_SECRET = 'wrong';
    await expect(finish(sara, ACCOUNT, stateFor(sara))).rejects.toThrow('إعدادات النظام');
    settings.GOOGLE_CLIENT_SECRET = 'google-secret';
    expect(await connection()).toBeNull();
    await connect();
    await expect(finish(sara, 'second@gmail.test', stateFor(sara))).rejects.toThrow(`مربوط بـ ${ACCOUNT}`);
    settings.GOOGLE_CLIENT_ID = '';
    expect(() => service.start(session(sara), ORIGIN)).toThrow('غير مُعد');
    expect(await as(() => service.status(tenant_id, sara.id))).toMatchObject({ is_available: false });
  });

  it('removes the calendars when the employee disconnects', async () => {
    await lead('one');
    await connect();
    google.state.fail = { status: 503, reason: 'backendError' };
    await expect(as(() => service.disconnect(tenant_id, sara.id))).rejects.toThrow('لم يرد جوجل');
    expect(await connection()).toMatchObject({ lease_until: null });
    expect(await as(() => service.disconnect(tenant_id, sara.id))).toEqual({ calendar_removed: true });
    expect(google.state.calendars.size).toBe(0);
    expect([...google.state.revoked]).toEqual([ACCOUNT]);
    expect(await connection()).toBeNull();
    expect(await as(() => db.repository(GoogleCalendarEvent).count({ where: { tenant_id } }))).toBe(0);
    expect(logged).toEqual([`ربط تقويم جوجل (${ACCOUNT})`, `فصل تقويم جوجل (${ACCOUNT})`]);

    await connect();
    google.state.revoked.add(ACCOUNT);
    expect(await as(() => service.disconnect(tenant_id, sara.id))).toEqual({ calendar_removed: false });
    expect(await connection()).toBeNull();
  });

  it('removes the calendar of stopped and deleted employees, but not the permission that a colleague shares', async () => {
    const omar = await db.user(tenant_id, { role: UserRole.ADMIN });
    await lead('one');
    await connect();
    await connect(omar);
    expect(google.state.calendars.size).toBe(4);
    await as(() => db.repository(User).update({ id: sara.id, tenant_id }, { is_active: false }));
    await sync.sync();
    expect(google.state.calendars.size).toBe(2);
    expect(google.state.revoked.size).toBe(0);
    expect(await connection()).toBeNull();
    await as(() => db.repository(User).delete({ id: omar.id, tenant_id }));
    await sync.sync();
    expect(google.state.calendars.size).toBe(0);
    expect(google.state.revoked.size).toBe(1);
    expect(await connection(omar)).toBeNull();
  });

  describe('tasks', () => {
    const DAY = '2027-05-20';
    const time = '2027-05-20T09:00:00.000Z';
    const write = (id: string, event: Parameters<typeof google.write>[3]) => google.write(ACCOUNT, TASKS_CALENDAR_NAME, id, event);
    const written = (summary: string, more: object = {}) => ({
      summary, start: { dateTime: '2027-05-20T12:00:00+03:00' }, end: { dateTime: '2027-05-20T14:00:00+03:00' }, ...more,
    });
    const task = (title: string, values: Partial<Task> = {}) =>
      db.save(Task, { tenant_id, user_id: sara.id, created_by: sara.id, title, due_at: new Date(time), ...values });
    const tasks = () => as(() => db.repository(Task).find({ where: { tenant_id, user_id: sara.id }, order: { title: 'ASC' } }));
    const titles = async () => (await tasks()).map(({ title }) => title);
    const edit = (id: string, values: Partial<Task>) => as(() => db.repository(Task).update({ id, tenant_id }, values));

    it('sends the tasks of the employee that have a date', async () => {
      await task('timed', { notes: 'a < b\nc' });
      await task('whole day', { due_at: new Date(`${DAY}T00:00:00Z`), is_all_day: true });
      await task('no date', { due_at: null });
      await task('late', { due_at: at(-50) });
      await task('done', { is_done: true });
      await task('of a colleague', { user_id: (await db.user(tenant_id)).id });
      await connect();
      expect(events()).toEqual([`timed @ ${time}`, `whole day @ ${DAY}`]);
      expect(google.eventNamed('timed')).toMatchObject({
        description: 'a &lt; b\nc', end: { dateTime: '2027-05-20T09:30:00.000Z' }, reminders: { overrides: [{ minutes: 10 }] },
      });
      expect(google.eventNamed('whole day')).toMatchObject({ end: { date: '2027-05-21' }, reminders: { overrides: [] } });
      expect([...google.state.calendars.values()].map(({ summary, timeZone }) => [summary, timeZone]))
        .toEqual([[CALENDAR_NAME, 'Europe/Istanbul'], [TASKS_CALENDAR_NAME, 'Europe/Istanbul']]);
      const before = google.state.requests.length;
      await sync.sync();
      await sync.sync();
      expect(google.state.requests.slice(before).filter((request) => !request.startsWith('GET'))).toEqual([]);
      expect(await titles()).toHaveLength(5);
    });

    it('takes over what the employee writes, changes and deletes in Google', async () => {
      await connect();
      write('one', written('اتصل بلينا', { description: '<p>السعر &amp; الموعد</p>سطر<br>ثان &#x1F600;' }));
      write('two', { summary: '', start: { date: DAY }, end: { date: '2027-05-23' } });
      write('three', written('✓ finished'));
      write('weekly', written('weekly', { recurrence: ['RRULE:FREQ=WEEKLY'] }));
      write('weekly_1', written('weekly', { recurringEventId: 'weekly' }));
      await sync.sync();
      expect(await titles()).toEqual(['finished', 'اتصل بلينا', 'بدون عنوان']);
      const [finished, call, day] = await tasks();
      expect(call).toMatchObject({
        notes: 'السعر & الموعد\nسطر\nثان 😀', due_at: new Date(time), is_all_day: false, is_done: false, is_from_google: true, created_by: sara.id,
      });
      expect(day).toMatchObject({ due_at: new Date(`${DAY}T00:00:00Z`), is_all_day: true });
      expect(finished).toMatchObject({ is_done: true, done_at: expect.any(Date) });

      write('one', { summary: '✅ اتصل بها', start: { dateTime: '2027-05-21T09:00:00Z' }, end: { dateTime: '2027-05-21T10:00:00Z' } });
      write('three', { summary: 'finished' });
      write('two', null);
      await sync.sync();
      expect(await tasks()).toMatchObject([
        { title: 'finished', is_done: false, done_at: null }, { id: call.id, title: 'اتصل بها', is_done: true, due_at: new Date('2027-05-21T09:00:00Z') },
      ]);
      // Nothing was sent back for what came from there.
      expect(google.state.requests.filter((request) => request.startsWith('P') && request.includes('/events'))).toEqual([]);
    });

    it('sends changes and keeps what only Google knows', async () => {
      await connect();
      write('one', written('one', { location: 'المكتب' }));
      await sync.sync();
      const [one] = await tasks();
      await edit(one.id, { title: 'uno', is_done: true, due_at: new Date('2027-06-01T08:00:00Z'), ends_at: new Date('2027-06-01T10:00:00Z') });
      await sync.sync();
      expect(google.eventNamed('✓ uno')).toMatchObject({
        id: 'one', location: 'المكتب', start: { dateTime: '2027-06-01T08:00:00.000Z' }, end: { dateTime: '2027-06-01T10:00:00.000Z' },
      });
      await edit(one.id, { is_done: false, is_all_day: true, ends_at: null, due_at: new Date('2027-06-02T00:00:00Z') });
      await sync.sync();
      expect(google.eventNamed('uno')).toMatchObject({ start: { date: '2027-06-02' }, end: { date: '2027-06-03' } });
      expect(google.eventNamed('uno')!.start).not.toHaveProperty('dateTime');

      await edit(one.id, { due_at: null, is_all_day: false });
      await sync.sync();
      expect(events()).toEqual([]);
      expect(await titles()).toEqual(['uno']);
      await edit(one.id, { due_at: new Date(time) });
      await sync.sync();
      expect(events()).toEqual([`uno @ ${time}`]);
      await as(() => db.repository(Task).delete({ id: one.id, tenant_id }));
      await sync.sync();
      await sync.sync();
      expect([events(), await titles()]).toEqual([[], []]);
    });

    it('keeps start, end and color equal on both sides', async () => {
      const meeting = await task('meeting', { ends_at: new Date('2027-05-20T10:00:00Z'), color: 'tomato' });
      const plain = await task('plain');
      await connect();
      expect(google.eventNamed('meeting')).toMatchObject({ end: { dateTime: '2027-05-20T10:00:00.000Z' }, colorId: '11' });
      expect(google.eventNamed('plain')).not.toHaveProperty('colorId');
      const idOf = (title: string) => google.eventNamed(title)!.id as string;
      const find = async (title: string) => (await tasks()).find((one) => one.title === title);

      write(idOf('meeting'), { end: { dateTime: '2027-05-20T14:30:00+03:00' }, colorId: '2' });
      // The end of this one is only the one that Google needs.
      write(idOf('plain'), { summary: 'plain 2', colorId: '7' });
      write('one', written('one', { colorId: '5' }));
      await sync.sync();
      expect(await find('meeting')).toMatchObject({ due_at: new Date(time), ends_at: new Date('2027-05-20T11:30:00Z'), color: 'sage' });
      expect(await find('plain 2')).toMatchObject({ id: plain.id, ends_at: null, color: 'peacock' });
      expect(await find('one')).toMatchObject({ ends_at: new Date('2027-05-20T11:00:00Z'), color: 'banana' });

      await edit(meeting.id, { ends_at: null, color: null });
      await sync.sync();
      expect(google.eventNamed('meeting')).toMatchObject({ end: { dateTime: '2027-05-20T09:30:00.000Z' }, colorId: null });
      await sync.sync();
      expect(await find('meeting')).toMatchObject({ ends_at: null, color: null });
    });

    it('takes over the end and color of events from before tasks had them', async () => {
      await connect();
      write('one', written('one', { colorId: '3' }));
      await sync.sync();
      const [one] = await tasks();
      const old = { ends_at: null, color: null };
      await edit(one.id, old);
      const hash = hashOf({ ...one, ...old });
      await as(() => db.repository(GoogleTaskEvent).update({ tenant_id }, { task_hash: hash, event_hash: hash }));
      await as(() => db.repository(GoogleCalendarConnection).update({ tenant_id, user_id: sara.id }, { tasks_read_version: 0 }));
      const before = google.state.requests.length;
      await sync.sync();
      expect(await tasks()).toMatchObject([{ id: one.id, ends_at: new Date('2027-05-20T11:00:00Z'), color: 'grape' }]);
      await sync.sync();
      const requests = google.state.requests.slice(before);
      expect(requests.filter((request) => !request.startsWith('GET'))).toEqual([]);
      expect(requests.at(-1)).toContain('syncToken=');
    });

    it('lets the later change win', async () => {
      const [here, there, kept] = [await task('here'), await task('there'), await task('kept')];
      await connect();
      const idOf = (title: string) => google.eventNamed(title)!.id as string;
      write(idOf('here'), { summary: 'google', updated: new Date(Date.now() - HOUR).toISOString() });
      await edit(here.id, { title: 'here 2' });
      await edit(there.id, { title: 'there 2' });
      write(idOf('there'), { summary: 'google 2', updated: new Date(Date.now() + HOUR).toISOString() });
      await edit(kept.id, { title: 'kept 2' });
      write(idOf('kept'), null);
      await sync.sync();
      expect(await titles()).toEqual(['google 2', 'here 2', 'kept 2']);
      expect(names()).toEqual(['google 2', 'here 2', 'kept 2']);
    });

    it('takes only "done" for a task that someone else gave', async () => {
      const boss = await db.user(tenant_id, { role: UserRole.ADMIN });
      const given = await task('given', { created_by: boss.id });
      await connect();
      const { id } = google.eventNamed('given')! as unknown as { id: string };
      write(id, { summary: '✔️ changed', start: { dateTime: '2027-05-22T09:00:00Z' } });
      await sync.sync();
      expect(await tasks()).toMatchObject([{ id: given.id, title: 'given', is_done: true, due_at: new Date(time) }]);
      expect(events()).toEqual([`✓ given @ ${time}`]);
      write(id, null);
      await sync.sync();
      expect(await titles()).toEqual(['given']);
      // Done, so it has no place in the calendar any more; an open one returns.
      await edit(given.id, { is_done: false });
      await sync.sync();
      expect(events()).toEqual([`given @ ${time}`]);
      // Someone else gets it.
      await edit(given.id, { user_id: boss.id });
      await sync.sync();
      expect(events()).toEqual([]);
      expect(await as(() => db.repository(Task).count({ where: { tenant_id } }))).toBe(1);
    });

    it('neither doubles nor loses anything when Google fails, forgets or loses the calendar', async () => {
      await connect();
      await task('one');
      google.state.fail = { status: 500, reason: 'backendError', after: true, match: 'POST' };
      await sync.sync();
      await sync.sync();
      expect(names()).toEqual(['one']);
      expect(await titles()).toEqual(['one']);

      write('two', written('two'));
      google.state.fail = { status: 500, reason: 'backendError', match: 'pageToken' };
      await sync.sync();
      await sync.sync();
      expect(await titles()).toEqual(['one', 'two']);

      google.state.forgotten = 1e9;
      write('three', written('three'));
      const calendar = [...google.state.calendars.values()].find(({ summary }) => summary === TASKS_CALENDAR_NAME)!;
      calendar.events.delete(google.eventNamed('one')!.id as string);
      await sync.sync();
      google.state.forgotten = 0;
      expect(await titles()).toEqual(['one', 'three', 'two']);
      expect(names()).toEqual(['one', 'three', 'two']);

      const id = [...google.state.calendars].find(([, value]) => value === calendar)![0];
      google.state.calendars.delete(id);
      await sync.sync();
      await sync.sync();
      expect(await titles()).toEqual(['one', 'three', 'two']);
      expect(names()).toEqual(['one', 'three', 'two']);
    });

    it('keeps the tasks after disconnecting', async () => {
      await task('one');
      await connect();
      await as(() => service.disconnect(tenant_id, sara.id));
      expect(google.state.calendars.size).toBe(0);
      expect(await titles()).toEqual(['one']);
      expect(await as(() => db.repository(GoogleTaskEvent).count({ where: { tenant_id } }))).toBe(0);
    });
  });
});
