import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AttendanceService } from '../attendance/attendance.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { UserDevicesService } from '../user-devices/user-devices.service';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';

describe('AuthService', () => {
  let service: AuthService;
  const findByEmail = vi.fn();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: UsersService,
          useValue: {
            findByEmail,
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: vi.fn(),
          },
        },
        { provide: UserDevicesService, useValue: {} },
        { provide: AuditLogService, useValue: { log: vi.fn(async () => undefined) } },
        { provide: AttendanceService, useValue: {} },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('accepts the right password only while the user is active', async () => {
    const user = {
      id: 'user-1',
      tenant_id: 'tenant-1',
      email: 'user@test',
      password_hash: await bcrypt.hash('correct-password', 4),
      is_active: true,
    };
    findByEmail.mockResolvedValue(user);
    const accepted = await service.validateUser(user.email, 'correct-password');
    expect(accepted).toMatchObject({ id: 'user-1' });
    expect(accepted).not.toHaveProperty('password_hash');
    expect(await service.validateUser(user.email, 'wrong-password')).toBeNull();

    findByEmail.mockResolvedValue({ ...user, is_active: false });
    expect(await service.validateUser(user.email, 'correct-password')).toBeNull();
  });
});
