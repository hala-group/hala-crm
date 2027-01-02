import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { openTestDatabase, type TestDatabase } from '../../../test/support/database';
import type { NotificationsService } from '../notifications/notifications.service';
import { UpdateTenantDto } from '../tenants/dto/update-tenant.dto';
import { Tenant } from '../tenants/entities/tenant.entity';
import { UpdateUserDto } from '../users/dto/update-user.dto';
import { isOnline, User, UserRole } from '../users/entities/user.entity';
import { UserDevice, UserDeviceStatus } from '../user-devices/entities/user-device.entity';
import { AttendanceService } from './attendance.service';
import { AttendanceRecord, AttendanceStatus } from './entities/attendance-record.entity';
import { PresenceService } from './presence.service';

/** A Monday; Istanbul is three hours ahead of UTC. */
const at = (time: string, day = '2026-11-16') => new Date(`${day}T${time}:00+03:00`);

describe('presence', () => {
  let db: TestDatabase;
  let service: PresenceService;
  let told: { tenant_id: string; user_id: string; title: string; description: string; reference_id: string }[];

  beforeAll(async () => {
    db = await openTestDatabase();
  });
  afterAll(() => db?.close());

  const start = (since: Date) => {
    const attendance = new AttendanceService(
      db.repository(AttendanceRecord), db.repository(Tenant), db.repository(UserDevice), db.repository(User),
    );
    const created = new PresenceService(db.repository(Tenant), db.repository(User), attendance, {
      create: async (tenant_id: string, values: object) => void told.push({ tenant_id, ...values } as never),
    } as unknown as NotificationsService);
    Object.assign(created, { watchingSince: since, lastRound: since });
    return created;
  };
  beforeEach(() => {
    told = [];
    service = start(at('06:00'));
  });

  const company = async (values: Partial<Tenant> = {}) => {
    const { id } = await db.tenant({
      work_days: ['monday', 'tuesday'], shift_start_time: '09:00', shift_end_time: '17:00', shift_timezone: 'Europe/Istanbul', ...values,
    });
    const admin = await db.user(id, { role: UserRole.ADMIN, created_at: at('00:00', '2026-11-01') });
    const rep = await db.user(id, { name: 'سارة', created_at: at('00:00', '2026-11-01') });
    return { id, admin, rep };
  };
  /** A round every minute, as the timer makes them, up to the given time. */
  const roundAt = async (now: Date) => {
    Object.assign(service, { lastRound: new Date(now.getTime() - 60_000) });
    await service.round(now);
  };
  const toldIn = (tenant_id: string) => told.filter((notice) => notice.tenant_id === tenant_id);

  it('tells the administrators once about each absence', async () => {
    const { id, admin, rep } = await company();
    await service.seen(id, rep.id, true, at('10:00'));
    await roundAt(at('10:29'));
    expect(toldIn(id)).toEqual([]);
    await roundAt(at('10:30'));
    await roundAt(at('10:31'));
    expect(toldIn(id)).toMatchObject([
      { user_id: admin.id, reference_id: rep.id, title: 'موظف منقطع: سارة', description: 'آخر ظهور الساعة 10:00 أثناء الدوام' },
    ]);
    // Back, and gone again.
    await service.seen(id, rep.id, true, at('11:00'));
    await roundAt(at('11:29'));
    expect(toldIn(id)).toHaveLength(1);
    await roundAt(at('11:30'));
    expect(toldIn(id)).toHaveLength(2);
  });

  it('tells about an employee who leaves the CRM open without using it', async () => {
    const { id, rep } = await company();
    await service.seen(id, rep.id, true, at('10:00'));
    for (const time of ['10:15', '10:29']) await service.seen(id, rep.id, false, at(time));
    await roundAt(at('10:29'));
    expect(toldIn(id)).toEqual([]);
    for (const time of ['10:30', '10:31']) {
      await service.seen(id, rep.id, false, at(time));
      await roundAt(at(time));
    }
    expect(toldIn(id).map(({ description }) => description)).toEqual(['النظام مفتوح بلا حركة منذ الساعة 10:00']);
    // Moving again ends the absence.
    await service.seen(id, rep.id, true, at('10:40'));
    await roundAt(at('11:09'));
    expect(toldIn(id)).toHaveLength(1);
  });

  it('tells about a CRM that was left open since the day before', async () => {
    const { id, rep } = await company();
    await service.seen(id, rep.id, true, at('17:00', '2026-11-13'));
    await service.seen(id, rep.id, false, at('09:30'));
    await roundAt(at('09:30'));
    expect(toldIn(id).map(({ description }) => description)).toEqual(['النظام مفتوح بلا حركة منذ بداية الدوام الساعة 09:00']);
  });

  it('counts from the start of the shift for those who have not appeared, in each shift again', async () => {
    const { id, rep } = await company();
    await service.seen(id, rep.id, true, at('16:55', '2026-11-13'));
    await roundAt(at('09:29'));
    expect(toldIn(id)).toEqual([]);
    await roundAt(at('09:30'));
    await roundAt(at('16:59'));
    expect(toldIn(id).map(({ description }) => description)).toEqual(['لم يظهر منذ بداية الدوام الساعة 09:00']);
    await roundAt(at('09:30', '2026-11-17'));
    expect(toldIn(id)).toHaveLength(2);
  });

  it('is silent outside the working hours and days', async () => {
    const { id } = await company();
    for (const now of [at('08:59'), at('17:00'), at('23:00'), at('12:00', '2026-11-18')]) await roundAt(now);
    expect(toldIn(id)).toEqual([]);
  });

  it('gives the hours after midnight to the day on which a night shift began', async () => {
    const { id } = await company({ work_days: ['monday'], shift_start_time: '22:00', shift_end_time: '07:00' });
    // Sunday's night is free, Monday's is not.
    await roundAt(at('02:00', '2026-11-16'));
    expect(toldIn(id)).toEqual([]);
    await roundAt(at('02:00', '2026-11-17'));
    expect(toldIn(id)).toHaveLength(1);
  });

  it('follows the hours and days of an employee who has their own', async () => {
    const { id, rep } = await company();
    await db.user(id, { name: 'ليلى', created_at: at('00:00', '2026-11-01'), working_hours: { work_days: ['monday'], start_time: '22:00', end_time: '06:00' } });
    await db.user(id, { name: 'علي', created_at: at('00:00', '2026-11-01'), working_hours: { work_days: ['sunday'], start_time: '09:00', end_time: '17:00' } });
    await roundAt(at('12:00'));
    expect(toldIn(id).map(({ reference_id }) => reference_id)).toEqual([rep.id]);
    await roundAt(at('22:29'));
    expect(toldIn(id)).toHaveLength(1);
    // Still the shift of Monday, after midnight.
    await roundAt(at('01:00', '2026-11-17'));
    expect(toldIn(id).map(({ title }) => title)).toEqual(['موظف منقطع: سارة', 'موظف منقطع: ليلى']);
    // Tuesday is not a day of hers.
    await roundAt(at('23:00', '2026-11-17'));
    expect(toldIn(id).filter(({ title }) => title.includes('ليلى'))).toHaveLength(1);
  });

  it('measures each employee by the hours that apply to them', async () => {
    const { id, admin, rep } = await company();
    const now = new Date();
    const clock = (hours: number) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' })
      .format(new Date(now.getTime() + hours * 3_600_000));
    const own = await db.user(id, { working_hours: { work_days: ['monday'], start_time: clock(-1), end_time: clock(5) } });
    const attendance = new AttendanceService(
      db.repository(AttendanceRecord), db.repository(Tenant), db.repository(UserDevice), db.repository(User),
    );
    for (const user of [own, rep]) {
      await db.repository(UserDevice).save(db.repository(UserDevice).create({
        tenant_id: id, user_id: user.id, device_id: 'desk', device_name: 'Desk', is_company_device: true, status: UserDeviceStatus.APPROVED,
      }));
      await attendance.recordLogin(user, { device_id: 'desk' });
    }
    const records = await db.repository(AttendanceRecord).find({ where: { tenant_id: id } });
    const of = (user: User) => records.find(({ user_id }) => user_id === user.id)!;
    expect(of(own)).toMatchObject({ shift_start_time: clock(-1), shift_end_time: clock(5), status: AttendanceStatus.LATE });
    expect(of(rep)).toMatchObject({ shift_start_time: '09:00', shift_end_time: '17:00' });

    // A later change leaves the day as it was.
    await db.repository(User).update({ id: own.id, tenant_id: id }, { working_hours: null });
    const day = of(own).shift_date;
    const report = await attendance.getAttendanceReport(id, { startDate: day, endDate: day, userId: own.id }, admin);
    expect(report.records).toMatchObject([{ status: AttendanceStatus.LATE, shift_start_time: clock(-1) }]);
  });

  it('accepts only hours that make sense', async () => {
    const wrong = async (working_hours: unknown) =>
      (await validate(plainToInstance(UpdateUserDto, { working_hours }), { whitelist: true })).length > 0;
    const hours = { work_days: ['monday'], start_time: '22:00', end_time: '07:00' };
    expect(await Promise.all([undefined, null, hours].map(wrong))).toEqual([false, false, false]);
    expect(await Promise.all([
      { ...hours, work_days: [] }, { ...hours, work_days: ['someday'] }, { ...hours, start_time: '24:00' }, { ...hours, end_time: '' }, {},
    ].map(wrong))).toEqual([true, true, true, true, true]);
  });

  it('follows the minutes that the company chose', async () => {
    const long = await company({ absence_alert_minutes: 60 });
    const off = await company({ absence_alert_minutes: 0 });
    await roundAt(at('09:59'));
    expect(toldIn(long.id)).toEqual([]);
    await roundAt(at('10:00'));
    expect([toldIn(long.id).length, toldIn(off.id).length]).toEqual([1, 0]);
  });

  it('does not watch administrators, stopped employees and test accounts', async () => {
    const { id, rep } = await company();
    await db.user(id, { is_active: false });
    await db.user(id, { is_test_account: true });
    await roundAt(at('12:00'));
    expect(toldIn(id).map(({ reference_id }) => reference_id)).toEqual([rep.id]);
  });

  it('blames nobody for the time in which the API itself was away', async () => {
    const { id, rep } = await company();
    await service.seen(id, rep.id, true, at('10:00'));
    service = start(at('12:00'));
    await service.round(at('12:01'));
    expect(toldIn(id)).toEqual([]);
    // The computer slept from 12:01 to 14:00.
    await service.round(at('14:00'));
    await roundAt(at('14:29'));
    expect(toldIn(id)).toEqual([]);
    await roundAt(at('14:30'));
    expect(toldIn(id)).toHaveLength(1);
  });

  it('tells once when two copies of the API look at the same time', async () => {
    const { id } = await company();
    const other = start(at('06:00'));
    Object.assign(other, { lastRound: at('11:59') });
    await Promise.all([roundAt(at('12:00')), other.round(at('12:00'))]);
    expect(toldIn(id)).toHaveLength(1);
  });

  it('shows who is connected, and nothing about the notices', async () => {
    const { rep } = await company();
    const now = Date.now();
    const seen = (minutes: number) => ({ last_seen_at: new Date(now - minutes * 60_000) });
    expect([isOnline(seen(2), now), isOnline(seen(3), now), isOnline({ last_seen_at: null }, now)]).toEqual([true, false, false]);
    expect(rep.toJSON()).toMatchObject({ is_online: false });
    expect(rep.toJSON()).not.toHaveProperty('absence_alerted_at');
  });

  it('accepts 5 to 480 minutes, or 0', async () => {
    const wrong = async (absence_alert_minutes: unknown) =>
      (await validate(plainToInstance(UpdateTenantDto, { absence_alert_minutes }), { whitelist: true })).length > 0;
    expect(await Promise.all([undefined, 0, 5, 480].map(wrong))).toEqual([false, false, false, false]);
    expect(await Promise.all([null, 4, 481, 7.5, '30'].map(wrong))).toEqual([true, true, true, true, true]);
  });
});
