import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { GoogleError } from '../../common/google/google-client';
import { SecretBox } from '../../common/utils/secret-box.util';
import { In, InjectRepository, Not, Repository, runAsSystem, runAsTenant } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { GoogleCalendarConnection, GoogleCalendarEvent } from './entities/google-calendar.entities';
import { followUpEvent } from './follow-up-event';
import { type CalendarEvent, GoogleCalendarClient, newEventId } from './google-calendar.client';
import { TASKS_CALENDAR_NAME, TaskSyncService } from './task-sync.service';

const EVERY_MS = 30_000;
const LEASE_MS = 5 * 60_000;
/** What is not done by then waits for the next round, well before the lease ends. */
const ROUND_MS = 60_000;
export const CALENDAR_NAME = 'HG SOCIAL';
const CALENDAR_NAMES = `${CALENDAR_NAME}, ${TASKS_CALENDAR_NAME}`;

const isMissing = (error: unknown) => error instanceof GoogleError && error.kind === 'missing';

/**
 * Keeps the calendars at Google up to date. The follow-ups go there and nothing comes back; for the tasks, which can
 * be changed on both sides, see `TaskSyncService`.
 */
@Injectable()
export class CalendarSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CalendarSyncService.name);
  private readonly workerId = randomUUID();
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(GoogleCalendarConnection) private readonly connections: Repository<GoogleCalendarConnection>,
    @InjectRepository(GoogleCalendarEvent) private readonly events: Repository<GoogleCalendarEvent>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    private readonly domains: DomainsService,
    private readonly google: GoogleCalendarClient,
    private readonly tasks: TaskSyncService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.google.isConfigured) return;
    this.timer = setInterval(() => void this.sync().catch(() => this.logger.warn('The calendars could not be read')), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Looks at every connection. They do not wait for each other. */
  async sync(): Promise<void> {
    const connections = await runAsSystem(() => this.connections.find());
    await Promise.allSettled(connections.map(({ id }) => this.syncOne(id)));
  }

  async syncOne(id: string): Promise<void> {
    const connection = await this.lease(id);
    if (!connection) return;
    const { tenant_id, user_id } = connection;
    await runAsTenant(tenant_id, async () => {
      try {
        const isAdmin = await this.users.count({ where: { id: user_id, tenant_id, is_active: true, role: UserRole.ADMIN } });
        if (!isAdmin) return await this.removeStopped(connection);
        // Only the employee can give the permission again.
        if (connection.problem !== 'access')
          await this.bringUpToDate(connection).catch((error) => {
            // The access token ended early, which also happens when the employee takes the permission back.
            if (!(error instanceof GoogleError) || error.kind !== 'expired') throw error;
            return this.google.freshToken(this.tokenOf(connection)).then(() => this.bringUpToDate(connection));
          });
        await this.release(connection);
      } catch (error) {
        const kind = error instanceof GoogleError ? error.kind : 'connection';
        this.logger.warn(`Calendar ${id} is not up to date: ${error instanceof GoogleError ? error.message : 'internal error'}`);
        await this.release(connection, { problem: kind === 'access' || kind === 'setup' ? kind : 'connection' });
      }
    });
  }

  /**
   * Deletes the calendars from Google and gives the permission back. False when Google no longer lets the CRM in, so
   * that they stay there. Throws when Google does not answer.
   */
  async cutOff(connection: GoogleCalendarConnection): Promise<boolean> {
    const { id, tenant_id, google_email, calendar_id, tasks_calendar_id } = connection;
    try {
      const refreshToken = this.tokenOf(connection);
      const access = await this.google.freshToken(refreshToken);
      for (const calendarId of [calendar_id, tasks_calendar_id].filter((value) => value !== null))
        await this.google.deleteCalendar(access, calendarId).catch((error) => {
          if (!isMissing(error)) throw error;
        });
      // Google takes the permission from the whole account, which a second user of the CRM may share.
      if (!(await this.connections.count({ where: { tenant_id, google_email, id: Not(id) } })))
        await this.google.revoke(refreshToken).catch(() => undefined);
      return true;
    } catch (error) {
      if (error instanceof GoogleError && error.kind !== 'connection') return false;
      throw error;
    }
  }

  /** Null while another round works on the connection. */
  async lease(id: string): Promise<GoogleCalendarConnection | null> {
    const now = new Date();
    return runAsSystem(async () => {
      const { modifiedCount } = await this.connections.model.updateOne(
        { _id: id, $or: [{ lease_until: null }, { lease_until: { $lt: now } }] },
        { $set: { lease_owner: this.workerId, lease_until: new Date(now.getTime() + LEASE_MS) } },
      );
      return modifiedCount ? this.connections.findOne({ where: { id } }) : null;
    });
  }

  async release({ id, tenant_id }: GoogleCalendarConnection, changes: Partial<GoogleCalendarConnection> = {}): Promise<void> {
    await this.connections.update({ id, tenant_id, lease_owner: this.workerId }, { ...changes, lease_until: null });
  }

  private async bringUpToDate(connection: GoogleCalendarConnection): Promise<void> {
    const { id, tenant_id } = connection;
    const deadline = Date.now() + ROUND_MS;
    const access = await this.google.accessToken(this.tokenOf(connection));
    await this.rename(connection, access);
    const newCalendar = async (name: string) => {
      const tenant = await this.tenants.findOne({ where: { id: tenant_id } });
      return this.google.createCalendar(access, name, tenant?.timezone || 'UTC');
    };
    const isDone = await this.sendFollowUps(connection, access, deadline, newCalendar);
    // The tasks do not wait for a long list of follow-ups.
    const areTasksDone = await this.tasks.sync(connection, access, deadline + ROUND_MS, newCalendar);
    if (isDone && areTasksDone) await this.connections.update({ id, tenant_id }, { synced_at: new Date(), problem: null });
  }

  /** Gives calendars that were made under earlier names the current ones. */
  private async rename(connection: GoogleCalendarConnection, access: string): Promise<void> {
    const { id, tenant_id, calendar_id, tasks_calendar_id, calendar_names } = connection;
    if (calendar_names === CALENDAR_NAMES) return;
    for (const [calendarId, name] of [[calendar_id, CALENDAR_NAME], [tasks_calendar_id, TASKS_CALENDAR_NAME]] as const)
      if (calendarId)
        await this.google.renameCalendar(access, calendarId, name).catch((error) => {
          // The employee deleted it. The sync makes a new one when it is needed.
          if (!isMissing(error)) throw error;
        });
    await this.connections.update({ id, tenant_id }, { calendar_names: CALENDAR_NAMES });
  }

  /** False when something is left for the next round. */
  private async sendFollowUps(
    connection: GoogleCalendarConnection, access: string, deadline: number, newCalendar: (name: string) => Promise<string>,
  ): Promise<boolean> {
    const { id, tenant_id } = connection;
    const connection_id = id;
    if (!connection.calendar_id) {
      connection.calendar_id = await newCalendar(CALENDAR_NAME);
      await this.connections.update({ id, tenant_id }, { calendar_id: connection.calendar_id });
    }
    const calendarId = connection.calendar_id;

    const stored = new Map((await this.events.find({ where: { tenant_id, connection_id } })).map((event) => [event.lead_id, event]));
    const leads = await this.leadsOf(connection);
    const current = new Set(leads.map((lead) => lead.id));
    for (const event of stored.values()) {
      if (current.has(event.lead_id)) continue;
      if (Date.now() > deadline) return false;
      if (event.content_hash)
        await this.google.deleteEvent(access, calendarId, event.event_id).catch((error) => {
          if (!isMissing(error)) throw error;
        });
      await this.events.delete({ id: event.id, tenant_id });
    }

    for (const lead of leads) {
      const event = stored.get(lead.id);
      if (!event && lead.follow_up_at!.getTime() < Date.now()) continue;
      const content = followUpEvent(lead, connection.app_origin);
      const content_hash = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      if (event?.content_hash === content_hash) continue;
      if (Date.now() > deadline) return false;
      const target = event ?? (await this.events.save(this.events.create({
        tenant_id, connection_id, lead_id: lead.id, event_id: newEventId(),
      })));
      const isThere = await this.put(access, calendarId, target, content);
      if (!isThere) {
        // The employee deleted the calendar. The next round makes a new one.
        await this.events.delete({ tenant_id, connection_id });
        await this.connections.update({ id, tenant_id }, { calendar_id: null });
        return false;
      }
      await this.events.update({ id: target.id, tenant_id }, { content_hash });
    }
    return true;
  }

  /** False when the calendar itself is gone. */
  private async put(access: string, calendarId: string, event: GoogleCalendarEvent, content: CalendarEvent): Promise<boolean> {
    if (event.content_hash) {
      try {
        await this.google.updateEvent(access, calendarId, event.event_id, content);
        return true;
      } catch (error) {
        if (!isMissing(error)) throw error;
        event.event_id = newEventId();
        await this.events.update({ id: event.id, tenant_id: event.tenant_id }, { event_id: event.event_id, content_hash: '' });
      }
    }
    try {
      await this.google.insertEvent(access, calendarId, event.event_id, content);
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      if (!(error instanceof GoogleError) || error.kind !== 'exists') throw error;
      // An earlier attempt made it, but its answer was lost.
      await this.google.updateEvent(access, calendarId, event.event_id, content);
      return true;
    }
  }

  /** The open leads of the employee that have a follow-up, in the domains that the employee may see. */
  private async leadsOf({ tenant_id, user_id }: GoogleCalendarConnection): Promise<Lead[]> {
    const leads = await this.leads.find({
      where: {
        tenant_id, assigned_to: user_id, follow_up_at: Not(null), stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
      },
      relations: { domain: true },
      order: { follow_up_at: 'ASC' },
    });
    const visible = new Set<string>();
    for (const domainId of new Set(leads.map(({ domain_id }) => domain_id)))
      if ((await this.domains.membersAmong(tenant_id, domainId, [user_id])).has(user_id)) visible.add(domainId);
    return leads.filter(({ domain_id }) => visible.has(domain_id));
  }

  /** A stopped or deleted employee does not keep the names of customers. */
  private async removeStopped(connection: GoogleCalendarConnection): Promise<void> {
    const { id, tenant_id, google_email } = connection;
    const isRemoved = await this.cutOff(connection);
    await this.connections.delete({ id, tenant_id });
    void this.auditLog.log(tenant_id, {
      module: 'calendar', action: AuditLogAction.DELETE, entity_type: 'google_calendar', entity_id: id, entity_name: google_email,
      description: isRemoved
        ? `حذف تقاويم النظام من حساب جوجل (${google_email}) لأن صاحبه ليس مديراً نشطاً`
        : `فصل حساب جوجل (${google_email}) لأن صاحبه ليس مديراً نشطاً، وتعذر حذف التقاويم من الحساب`,
    });
  }

  private tokenOf({ refresh_token }: GoogleCalendarConnection): string {
    try {
      return new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY')).decrypt(refresh_token);
    } catch {
      throw new GoogleError('access', 'the stored permission cannot be decrypted');
    }
  }
}
