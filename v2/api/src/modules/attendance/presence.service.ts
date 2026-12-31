import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository, Not, Repository, runAsSystem, runAsTenant } from '../../database';
import { NotificationCategory } from '../notifications/entities/notification.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { DEFAULT_ABSENCE_MINUTES, DEFAULT_WORK_DAYS, Tenant } from '../tenants/entities/tenant.entity';
import { isOnline, User, UserRole } from '../users/entities/user.entity';
import { AttendanceService } from './attendance.service';

const EVERY_MS = 60_000;
/** After a longer pause between two rounds, the API was asleep or without its database, and could see nobody. */
const LONGEST_PAUSE_MS = 3 * EVERY_MS;
const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Records when users were last seen and last active, and tells the administrators who is absent during working hours. */
@Injectable()
export class PresenceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PresenceService.name);
  private timer?: NodeJS.Timeout;
  private watchingSince = new Date();
  private lastRound = this.watchingSince;

  constructor(
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly attendance: AttendanceService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.round().catch(() => this.logger.warn('Absences could not be checked')), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async seen(tenant_id: string, id: string, isActive = true, now = new Date()): Promise<void> {
    await this.users.update({ id, tenant_id }, { last_seen_at: now, ...(isActive && { last_active_at: now }) });
  }

  async round(now = new Date()): Promise<void> {
    if (now.getTime() - this.lastRound.getTime() > LONGEST_PAUSE_MS) this.watchingSince = now;
    const tenants = await runAsSystem(() => this.tenants.find({ where: { is_active: true } }));
    for (const tenant of tenants) await runAsTenant(tenant.id, () => this.check(tenant, now));
    this.lastRound = now;
  }

  private async check(tenant: Tenant, now: Date): Promise<void> {
    const minutes = tenant.absence_alert_minutes ?? DEFAULT_ABSENCE_MINUTES;
    const { shiftDate, shiftStartDateTime: start, shiftEndDateTime: end } = this.attendance.resolveShiftInfo(tenant, now);
    const day = DAY_KEYS[new Date(`${shiftDate}T12:00:00Z`).getUTCDay()];
    if (!minutes || now < start || now >= end || !(tenant.work_days ?? DEFAULT_WORK_DAYS).includes(day)) return;

    const tenant_id = tenant.id;
    const employees = await this.users.find({
      where: { tenant_id, is_active: true, is_test_account: Not(true), role: Not(UserRole.ADMIN) },
    });
    for (const user of employees) {
      const awaySince = latest(start, user.last_active_at, user.created_at);
      if (now.getTime() - latest(awaySince, this.watchingSince).getTime() < minutes * 60_000) continue;
      if (user.absence_alerted_at && user.absence_alerted_at >= awaySince) continue;
      // Only one of several running copies of the API gets to tell, and nobody who has just come back is reported.
      const { affected } = await this.users.update(
        { id: user.id, tenant_id, last_active_at: user.last_active_at ?? null, absence_alerted_at: user.absence_alerted_at ?? null },
        { absence_alerted_at: now },
      );
      if (affected) await this.tell(tenant, user, start, now);
    }
  }

  private async tell(tenant: Tenant, user: User, start: Date, now: Date): Promise<void> {
    const time = (date: Date) =>
      new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tenant.shift_timezone }).format(date);
    const { last_seen_at, last_active_at } = user;
    const sinceStart = `منذ بداية الدوام الساعة ${time(start)}`;
    let description = `لم يظهر ${sinceStart}`;
    if (isOnline(user, now.getTime()))
      description = `النظام مفتوح بلا حركة ${last_active_at && last_active_at > start ? `منذ الساعة ${time(last_active_at)}` : sinceStart}`;
    else if (last_seen_at && last_seen_at > start) description = `آخر ظهور الساعة ${time(last_seen_at)} أثناء الدوام`;

    const admins = await this.users.find({ where: { tenant_id: tenant.id, role: UserRole.ADMIN, is_active: true } });
    for (const admin of admins)
      await this.notifications.create(tenant.id, {
        user_id: admin.id,
        title: `موظف منقطع: ${user.name}`,
        description,
        category: NotificationCategory.SYSTEM,
        is_important: true,
        reference_type: 'absence',
        reference_id: user.id,
      });
  }
}

const latest = (...dates: (Date | null)[]) => new Date(Math.max(...dates.map((date) => date?.getTime() ?? 0)));
