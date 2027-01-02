import { Injectable } from '@nestjs/common';
import { GoogleError } from '../../common/google/google-client';
import { In, InjectRepository, Not, Repository } from '../../database';
import { isGiven, Task } from '../tasks/entities/task.entity';
import { GoogleCalendarConnection, GoogleTaskEvent } from './entities/google-calendar.entities';
import { GoogleCalendarClient, type GoogleEvent, newEventId } from './google-calendar.client';
import { hashOf, LENGTH_MS, newTaskEvent, readEvent, taskEvent } from './task-event';

export const TASKS_CALENDAR_NAME = 'HG TASK';
/** Higher whenever tasks take over more of an event, to read the events once more that did not change since. */
const READ_VERSION = 1;
/** A whole day is over at another moment in each time zone. */
const OVER_MS = 36 * 3_600_000;

const is = (error: unknown, kind: GoogleError['kind']) => error instanceof GoogleError && error.kind === kind;

/**
 * Keeps the tasks of an employee and one calendar at Google equal, in both directions. `CalendarSyncService` makes sure
 * that only one round at a time works on a connection.
 */
@Injectable()
export class TaskSyncService {
  constructor(
    @InjectRepository(GoogleCalendarConnection) private readonly connections: Repository<GoogleCalendarConnection>,
    @InjectRepository(GoogleTaskEvent) private readonly links: Repository<GoogleTaskEvent>,
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    private readonly google: GoogleCalendarClient,
  ) {}

  /** False when something is left for the next round. */
  async sync(
    connection: GoogleCalendarConnection, access: string, deadline: number, newCalendar: (name: string) => Promise<string>,
  ): Promise<boolean> {
    const { id, tenant_id } = connection;
    if (!connection.tasks_calendar_id) {
      connection.tasks_calendar_id = await newCalendar(TASKS_CALENDAR_NAME);
      connection.tasks_sync_token = null;
      await this.connections.update({ id, tenant_id }, { tasks_calendar_id: connection.tasks_calendar_id, tasks_sync_token: null });
    }
    try {
      await this.receive(connection, access);
      return await this.send(connection, access, deadline);
    } catch (error) {
      if (!is(error, 'missing')) throw error;
      // The employee deleted the whole calendar. That is no reason to delete the tasks: the next round makes a new one.
      await this.links.delete({ tenant_id, connection_id: id });
      await this.connections.update({ id, tenant_id }, { tasks_calendar_id: null, tasks_sync_token: null });
      return false;
    }
  }

  /** Takes over what changed at Google. */
  private async receive(connection: GoogleCalendarConnection, access: string): Promise<void> {
    const { id, tenant_id } = connection;
    const tasks_sync_token = connection.tasks_read_version === READ_VERSION ? connection.tasks_sync_token : null;
    const { events, syncToken, isFull } = await this.google.changedEvents(access, connection.tasks_calendar_id!, tasks_sync_token);
    if (events.length) {
      const found = await this.links.find({ where: { tenant_id, connection_id: id, event_id: In(events.map((event) => event.id)) } });
      const links = new Map(found.map((link) => [link.event_id, link]));
      for (const event of events) await this.links.transaction(() => this.apply(connection, event, links.get(event.id)));
    }
    if (isFull) {
      // Deletions that Google has forgotten cannot be told from other gaps, so these events are made again.
      const gone = await this.links.find({ where: { tenant_id, connection_id: id, event_hash: Not('') } });
      const there = new Set(events.map((event) => event.id));
      const lost = gone.filter(({ event_id }) => !there.has(event_id)).map((link) => link.id);
      if (lost.length) await this.links.update({ tenant_id, id: In(lost) }, { event_hash: '' });
    }
    // Only now: after a failure, the same changes come again, and applying them twice changes nothing.
    if (syncToken !== tasks_sync_token) await this.connections.update({ id, tenant_id }, { tasks_sync_token: syncToken, tasks_read_version: READ_VERSION });
  }

  private async apply({ id, tenant_id, user_id }: GoogleCalendarConnection, event: GoogleEvent, link?: GoogleTaskEvent): Promise<void> {
    const task = link && (await this.tasks.findOne({ where: { id: link.task_id, tenant_id, user_id } }));
    if (event.status === 'cancelled') {
      if (!link) return;
      await this.links.delete({ id: link.id, tenant_id });
      // One that someone else gave, or that was changed here in the meantime, comes back with the next step.
      if (task && !isGiven(task) && hashOf(task) === link.task_hash) await this.tasks.delete({ id: task.id, tenant_id });
      return;
    }
    const read = readEvent(event);
    if (!read) return;
    const { length_ms, ...content } = read;
    const event_hash = hashOf(content);
    const known = { length_ms, is_all_day: content.is_all_day };
    // The end that the event only got because Google wants one.
    if (task && !task.is_all_day && !task.ends_at && length_ms === LENGTH_MS) content.ends_at = null;

    if (!link) {
      if (event.recurrence || event.recurringEventId) return;
      const made = await this.tasks.save(this.tasks.create({
        ...content, tenant_id, user_id, created_by: user_id, is_from_google: true, done_at: content.is_done ? new Date() : null,
      }));
      await this.links.save(this.links.create({
        ...known, tenant_id, connection_id: id, task_id: made.id, event_id: event.id, event_hash, task_hash: hashOf(content),
      }));
      return;
    }
    if (known.length_ms !== link.length_ms || known.is_all_day !== link.is_all_day)
      await this.links.update({ id: link.id, tenant_id }, known);
    // Without a hash, an earlier attempt to write the event did not finish, and the next step repeats it.
    if (!task || !link.event_hash || link.event_hash === event_hash) return;

    const isChangedHere = hashOf(task) !== link.task_hash;
    if (isChangedHere && task.updated_at.getTime() > new Date(event.updated ?? 0).getTime()) return;
    const done = content.is_done === task.is_done ? {} : { is_done: content.is_done, done_at: content.is_done ? new Date() : null };
    await this.tasks.update({ id: task.id, tenant_id }, isGiven(task) ? done : { ...content, ...done });
    // For a task from someone else, the missing hash makes the next step put the other changes back.
    await this.links.update({ id: link.id, tenant_id }, { event_hash, task_hash: isGiven(task) ? '' : hashOf(content) });
  }

  /** Tells Google what is different here. */
  private async send(connection: GoogleCalendarConnection, access: string, deadline: number): Promise<boolean> {
    const { id: connection_id, tenant_id, user_id } = connection;
    const calendarId = connection.tasks_calendar_id!;
    const links = new Map((await this.links.find({ where: { tenant_id, connection_id } })).map((link) => [link.task_id, link]));
    const tasks = await this.tasks.find({
      where: { tenant_id, user_id, due_at: Not(null), or: [{ is_done: false }, { id: In([...links.keys()]) }] }, order: { due_at: 'ASC' },
    });
    const current = new Set(tasks.map((task) => task.id));
    for (const link of links.values()) {
      if (current.has(link.task_id)) continue;
      if (Date.now() > deadline) return false;
      await this.google.deleteEvent(access, calendarId, link.event_id).catch((error) => {
        if (!is(error, 'missing')) throw error;
      });
      await this.links.delete({ id: link.id, tenant_id });
    }

    for (const task of tasks) {
      const task_hash = hashOf(task);
      let link = links.get(task.id);
      if (link?.event_hash && link.task_hash === task_hash) continue;
      // What was already late before the connection does not fill the calendar.
      if (!link && task.due_at!.getTime() + (task.is_all_day ? OVER_MS : 0) < Date.now()) continue;
      if (Date.now() > deadline) return false;
      link ??= await this.links.save(this.links.create({ tenant_id, connection_id, task_id: task.id, event_id: newEventId() }));
      const stored = readEvent(await this.put(access, calendarId, link, task, connection.app_origin));
      const { length_ms, is_all_day } = stored ?? link;
      await this.links.update({ id: link.id, tenant_id }, { task_hash, event_hash: hashOf(stored ?? task), length_ms, is_all_day });
    }
    return true;
  }

  private async put(access: string, calendarId: string, link: GoogleTaskEvent, task: Task, origin: string): Promise<GoogleEvent> {
    const change = () => this.google.patchTask(access, calendarId, link.event_id, taskEvent(task, link));
    if (link.event_hash) {
      try {
        return await change();
      } catch (error) {
        // Deleted in this moment. The event is made again, because the task was changed here as well.
        if (!is(error, 'missing')) throw error;
        link.event_id = newEventId();
        await this.links.update({ id: link.id, tenant_id: link.tenant_id }, { event_id: link.event_id, event_hash: '' });
      }
    }
    try {
      return await this.google.insertTask(access, calendarId, link.event_id, newTaskEvent(task, link, origin));
    } catch (error) {
      // An earlier attempt made it, but its answer was lost.
      if (is(error, 'exists')) return change();
      throw error;
    }
  }
}
