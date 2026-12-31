import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { isLegacyHash, passwordMatches } from '../../common/utils/password.util';
import { User, UserRole } from '../users/entities/user.entity';
import { UserDevicesService } from '../user-devices/user-devices.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { AttendanceService } from '../attendance/attendance.service';
import { LoginDto } from './dto/login.dto';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private userDevicesService: UserDevicesService,
    private auditLogService: AuditLogService,
    private attendanceService: AttendanceService,
  ) {}

  async validateUser(
    email: string,
    pass: string,
    meta?: { clientIp?: string; userAgent?: string },
  ): Promise<any> {
    const user = await this.usersService.findByEmail(email);
    if (user?.is_active && (await passwordMatches(pass, user.password_hash))) {
      if (isLegacyHash(user.password_hash)) await this.usersService.renewHash(user, pass);
      const { password_hash, ...result } = user;
      return result;
    }

    // Record failed login attempts cleanly inside tenant's security audit log
    if (user?.tenant_id) {
      this.auditLogService
        .log(user.tenant_id, {
          user_id: user.id,
          module: 'auth',
          action: AuditLogAction.FAILED_LOGIN,
          entity_type: 'User',
          entity_id: user.id,
          entity_name: user.name || email,
          description: `محاولة تسجيل دخول فاشلة للحساب (${email})`,
          ip_address: meta?.clientIp || '',
          user_agent: meta?.userAgent || '',
        })
        .catch(() => {});
    }

    return null;
  }

  async login(user: Partial<User>, loginDto?: LoginDto, clientIp: string = '') {
    // User instruction: Exempt Admin role completely from device authorization
    const isAdmin =
      user.role === UserRole.ADMIN ||
      String(user.role).toLowerCase() === 'admin';

    if (!isAdmin) {
      const authResult = await this.userDevicesService.checkDeviceAuthorization(
        user as User,
        loginDto || {},
        clientIp,
      );

      if (authResult.status !== 'approved') {
        void this.auditLogService.log(user.tenant_id!, {
          user_id: user.id,
          module: 'auth',
          action: AuditLogAction.DEVICE_AUTH,
          entity_type: 'UserDevice',
          entity_id: authResult.device_id,
          entity_name: user.name,
          description: `طلب تسجيل دخول بانتظار اعتماد الجهاز للمستخدم ${user.name}`,
          ip_address: clientIp,
          user_agent: loginDto?.browser || loginDto?.os || '',
        });

        return {
          status: authResult.status,
          message: authResult.message,
          device_id: authResult.device_id,
        };
      }
    }

    const payload = { 
      email: user.email, 
      sub: user.id, 
      role: user.role, 
      tenantId: user.tenant_id 
    };

    void this.auditLogService.log(user.tenant_id!, {
      user_id: user.id,
      module: 'auth',
      action: AuditLogAction.LOGIN,
      entity_type: 'User',
      entity_id: user.id,
      entity_name: user.name,
      description: `تسجيل دخول ناجح للمستخدم ${user.name}`,
      ip_address: clientIp,
      user_agent: loginDto?.browser || loginDto?.os || '',
    });

    // Record login event for Attendance tracking
    this.attendanceService.recordLogin(user as User, {
      device_id: loginDto?.device_id,
      device_name: loginDto?.device_name,
      ip_address: clientIp,
      browser: loginDto?.browser,
      os: loginDto?.os,
    }).catch(() => {});
    
    return {
      status: 'approved',
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        tenant_id: user.tenant_id,
      },
    };
  }
}
