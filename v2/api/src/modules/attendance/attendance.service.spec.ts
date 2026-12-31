import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '../../database';
import { AttendanceService } from './attendance.service';
import { AttendanceRecord, AttendanceStatus } from './entities/attendance-record.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { UserDevice } from '../user-devices/entities/user-device.entity';
import { User, UserRole } from '../users/entities/user.entity';

describe('AttendanceService policy evaluation', () => {
  let service: AttendanceService;

  const tenant = {
    id: 'tenant-1',
    shift_start_time: '22:00',
    shift_end_time: '07:00',
    grace_period_minutes: 15,
    max_late_minutes: 180,
    min_session_minutes: 30,
    shift_timezone: 'Africa/Cairo',
    auto_logout_after_minutes: 60,
  } as Tenant;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AttendanceService,
        { provide: getRepositoryToken(AttendanceRecord), useValue: {} },
        { provide: getRepositoryToken(Tenant), useValue: {} },
        { provide: getRepositoryToken(UserDevice), useValue: {} },
        { provide: getRepositoryToken(User), useValue: {} },
      ],
    }).compile();

    service = module.get(AttendanceService);
  });

  it('reclassifies early-morning 07:11-07:29 sessions (551m past 22:00) as out_of_shift', () => {
    const record = {
      id: 'rec-1',
      shift_date: '2026-11-18',
      check_in_time: new Date('2026-11-19T05:11:00Z'), // 07:11 Africa/Cairo
      check_out_time: new Date('2026-11-19T05:29:00Z'), // 07:29 Africa/Cairo (18 min)
      is_company_device: true,
      status: AttendanceStatus.LATE,
      delay_minutes: 551,
      shift_start_time: '22:00',
      shift_end_time: '07:00',
      timezone: 'Africa/Cairo',
    } as AttendanceRecord;

    const evaluated = service.evaluateRecordForPolicy(
      record,
      tenant,
      '2026-12-02',
      new Date('2026-12-02T20:00:00Z'),
    );

    expect(evaluated.status).toBe(AttendanceStatus.OUT_OF_SHIFT);
    expect(evaluated.delay_minutes).toBe(0);
    expect(evaluated.session_duration_minutes).toBe(18);
  });

  it('keeps sessions within max_late_minutes and >= 30m duration as late with accurate delay', () => {
    const record = {
      id: 'rec-2',
      shift_date: '2026-11-20',
      check_in_time: new Date('2026-11-20T20:45:00Z'), // 22:45 Cairo (+45m)
      check_out_time: new Date('2026-11-21T04:55:00Z'), // 06:55 Cairo
      is_company_device: true,
      status: AttendanceStatus.LATE,
      delay_minutes: 45,
      shift_start_time: '22:00',
      shift_end_time: '07:00',
      timezone: 'Africa/Cairo',
    } as AttendanceRecord;

    const evaluated = service.evaluateRecordForPolicy(
      record,
      tenant,
      '2026-12-02',
      new Date('2026-12-02T20:00:00Z'),
    );

    expect(evaluated.status).toBe(AttendanceStatus.LATE);
    expect(evaluated.delay_minutes).toBe(45);
  });

  it('marks finished short sessions (<30m) as out_of_shift even if started near 22:00', () => {
    const record = {
      id: 'rec-3',
      shift_date: '2026-11-20',
      check_in_time: new Date('2026-11-20T20:30:00Z'), // 22:30 Cairo
      check_out_time: new Date('2026-11-20T20:42:00Z'), // 12m session
      is_company_device: true,
      status: AttendanceStatus.LATE,
      delay_minutes: 30,
      shift_start_time: '22:00',
      shift_end_time: '07:00',
      timezone: 'Africa/Cairo',
    } as AttendanceRecord;

    const evaluated = service.evaluateRecordForPolicy(
      record,
      tenant,
      '2026-12-02',
      new Date('2026-12-02T20:00:00Z'),
    );

    expect(evaluated.status).toBe(AttendanceStatus.OUT_OF_SHIFT);
    expect(evaluated.delay_minutes).toBe(0);
  });

  it('keeps non_company_device as violation rather than out_of_shift', () => {
    const record = {
      id: 'rec-4',
      shift_date: '2026-11-20',
      check_in_time: null,
      check_out_time: null,
      is_company_device: false,
      status: AttendanceStatus.NON_COMPANY_DEVICE,
      delay_minutes: 0,
      user: { role: UserRole.SALES_REP } as User,
    } as unknown as AttendanceRecord;

    const evaluated = service.evaluateRecordForPolicy(record, tenant, '2026-12-02');
    expect(evaluated.status).toBe(AttendanceStatus.NON_COMPANY_DEVICE);
  });
});
