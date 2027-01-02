import { Injectable, NotFoundException } from '@nestjs/common';
import { Contains, In, InjectRepository, Repository, Where } from '../../database';
import { UserDevice, UserDeviceStatus } from './entities/user-device.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationCategory } from '../notifications/entities/notification.entity';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { ApproveDeviceDto } from './dto/approve-device.dto';
import { QueryUserDevicesDto } from './dto/query-user-devices.dto';

export interface DeviceAuthResult {
  status: 'approved' | 'pending' | 'rejected';
  message?: string;
  device_id?: string;
}

@Injectable()
export class UserDevicesService {
  constructor(
    @InjectRepository(UserDevice)
    private readonly userDeviceRepository: Repository<UserDevice>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly notificationsService: NotificationsService,
    private readonly auditLogService: AuditLogService,
  ) {}

  async checkDeviceAuthorization(
    user: User,
    loginDto: {
      device_id?: string;
      device_name?: string;
      browser?: string;
      os?: string;
    },
    clientIp: string,
  ): Promise<DeviceAuthResult> {
    const deviceId = loginDto.device_id?.trim() || 'unknown_device';

    let device = await this.userDeviceRepository.findOne({
      where: {
        tenant_id: user.tenant_id,
        user_id: user.id,
        device_id: deviceId,
      },
    });

    if (device) {
      if (device.status === UserDeviceStatus.APPROVED) {
        device.last_used_at = new Date();
        if (clientIp) device.ip_address = clientIp;
        await this.userDeviceRepository.save(device);
        return { status: 'approved' };
      }

      if (device.status === UserDeviceStatus.PENDING) {
        device.last_used_at = new Date();
        if (clientIp) device.ip_address = clientIp;
        await this.userDeviceRepository.save(device);
        return {
          status: 'pending',
          message:
            'طلب اعتماد هذا الجهاز لا يزال قيد مراجعة مدير النظام. يرجى الانتظار حتى تتم الموافقة ثم المحاولة مجدداً.',
          device_id: deviceId,
        };
      }

      if (device.status === UserDeviceStatus.REJECTED) {
        return {
          status: 'rejected',
          message:
            'تم رفض اعتماد هذا الجهاز من قِبل مدير النظام. يرجى التواصل مع الإدارة.',
          device_id: deviceId,
        };
      }

      if (device.status === UserDeviceStatus.REVOKED) {
        // Re-request approval after revocation
        device.status = UserDeviceStatus.PENDING;
        device.device_name = loginDto.device_name || device.device_name;
        device.browser = loginDto.browser || device.browser;
        device.os = loginDto.os || device.os;
        device.ip_address = clientIp;
        device.last_used_at = new Date();
        await this.userDeviceRepository.save(device);

        await this.notifyAdminsNewDevice(user.tenant_id, user, device);

        return {
          status: 'pending',
          message:
            'تم إعادة إرسال طلب اعتماد هذا الجهاز إلى مدير النظام بنجاح. يرجى الانتظار حتى موافقة الإدارة.',
          device_id: deviceId,
        };
      }
    }

    // Device does not exist: create pending request
    device = this.userDeviceRepository.create({
      tenant_id: user.tenant_id,
      user_id: user.id,
      device_id: deviceId,
      device_name: loginDto.device_name || 'جهاز غير معروف',
      browser: loginDto.browser || 'متصفح غير محدد',
      os: loginDto.os || 'نظام غير محدد',
      ip_address: clientIp,
      status: UserDeviceStatus.PENDING,
      is_company_device: false,
      last_used_at: new Date(),
    });

    await this.userDeviceRepository.save(device);
    await this.notifyAdminsNewDevice(user.tenant_id, user, device);

    return {
      status: 'pending',
      message:
        'تم إرسال طلب اعتماد هذا الجهاز إلى مدير النظام بنجاح. يرجى الانتظار حتى موافقة الإدارة ثم الضغط مجدداً على تسجيل الدخول.',
      device_id: deviceId,
    };
  }

  async getPendingDevices(tenantId: string): Promise<UserDevice[]> {
    return this.userDeviceRepository.find({
      where: {
        tenant_id: tenantId,
        status: UserDeviceStatus.PENDING,
      },
      relations: { user: true },
      order: {
        created_at: 'DESC',
      },
    });
  }

  async findAll(tenantId: string, query: QueryUserDevicesDto): Promise<UserDevice[]> {
    const where: Where<UserDevice> = { tenant_id: tenantId };
    if (query.status) where.status = query.status;
    if (typeof query.is_company_device === 'boolean') where.is_company_device = query.is_company_device;

    if (query.search?.trim()) {
      const matches = Contains(query.search.trim());
      const users = await this.userRepository.find({
        where: { tenant_id: tenantId, name: matches },
        select: { id: true },
      });
      where.or = [
        { user_id: In(users.map((user) => user.id)) },
        { device_name: matches },
        { browser: matches },
        { os: matches },
        { ip_address: matches },
      ];
    }

    return this.userDeviceRepository.find({
      where,
      relations: { user: true, approvedByUser: true },
      order: { last_used_at: 'DESC', created_at: 'DESC' },
    });
  }

  async approve(
    tenantId: string,
    id: string,
    adminUser: User,
    dto: ApproveDeviceDto,
  ): Promise<UserDevice> {
    const device = await this.userDeviceRepository.findOne({
      where: { id, tenant_id: tenantId },
      relations: { user: true },
    });

    if (!device) {
      throw new NotFoundException('الجهاز غير موجود');
    }

    device.status = UserDeviceStatus.APPROVED;
    device.is_company_device = dto.is_company_device === true;
    device.approved_by = adminUser.id;
    device.approved_at = new Date();

    const saved = await this.userDeviceRepository.save(device);

    try {
      await this.notificationsService.create(tenantId, {
        user_id: device.user_id,
        title: 'تم اعتماد جهازك بنجاح',
        description: `تمت الموافقة على جهازك (${device.device_name}) من قِبل مدير النظام. يمكنك الآن تسجيل الدخول مباشرة.`,
        category: NotificationCategory.SYSTEM,
        is_important: true,
        reference_type: 'user_device',
        reference_id: device.id,
      });
    } catch {
      // Ignore notification failures
    }

    void this.auditLogService.log(tenantId, {
      user_id: adminUser.id,
      module: 'devices',
      action: AuditLogAction.DEVICE_AUTH,
      entity_type: 'UserDevice',
      entity_id: device.id,
      entity_name: device.device_name,
      description: `اعتماد جهاز (${device.device_name}) للموظف ${device.user?.name || ''}${dto.is_company_device ? ' وتعيينه كجهاز شركة' : ''}`,
      new_values: { status: 'approved', is_company_device: dto.is_company_device },
    });

    return saved;
  }

  async reject(
    tenantId: string,
    id: string,
    adminUser: User,
  ): Promise<UserDevice> {
    const device = await this.userDeviceRepository.findOne({
      where: { id, tenant_id: tenantId },
      relations: { user: true },
    });

    if (!device) {
      throw new NotFoundException('الجهاز غير موجود');
    }

    device.status = UserDeviceStatus.REJECTED;
    device.approved_by = adminUser.id;
    device.approved_at = new Date();

    const saved = await this.userDeviceRepository.save(device);

    try {
      await this.notificationsService.create(tenantId, {
        user_id: device.user_id,
        title: 'تم رفض طلب اعتماد الجهاز',
        description: `تم رفض اعتماد جهازك (${device.device_name}) من قِبل مدير النظام.`,
        category: NotificationCategory.SYSTEM,
        is_important: true,
        reference_type: 'user_device',
        reference_id: device.id,
      });
    } catch {
      // Ignore notification failures
    }

    void this.auditLogService.log(tenantId, {
      user_id: adminUser.id,
      module: 'devices',
      action: AuditLogAction.DEVICE_AUTH,
      entity_type: 'UserDevice',
      entity_id: device.id,
      entity_name: device.device_name,
      description: `رفض طلب اعتماد جهاز (${device.device_name}) للموظف ${device.user?.name || ''}`,
      new_values: { status: 'rejected' },
    });

    return saved;
  }

  async revoke(
    tenantId: string,
    id: string,
    adminUser: User,
  ): Promise<UserDevice> {
    const device = await this.userDeviceRepository.findOne({
      where: { id, tenant_id: tenantId },
    });

    if (!device) {
      throw new NotFoundException('الجهاز غير موجود');
    }

    device.status = UserDeviceStatus.REVOKED;
    const saved = await this.userDeviceRepository.save(device);

    void this.auditLogService.log(tenantId, {
      user_id: adminUser.id,
      module: 'devices',
      action: AuditLogAction.DEVICE_AUTH,
      entity_type: 'UserDevice',
      entity_id: device.id,
      entity_name: device.device_name,
      description: `إلغاء اعتماد الجهاز (${device.device_name}) للموظف`,
      new_values: { status: 'revoked' },
    });

    return saved;
  }

  async toggleCompanyDevice(
    tenantId: string,
    id: string,
    isCompany?: boolean,
    adminUser?: User,
  ): Promise<UserDevice> {
    const device = await this.userDeviceRepository.findOne({
      where: { id, tenant_id: tenantId },
    });

    if (!device) {
      throw new NotFoundException('الجهاز غير موجود');
    }

    const oldVal = device.is_company_device;
    device.is_company_device =
      typeof isCompany === 'boolean' ? isCompany : !device.is_company_device;

    const saved = await this.userDeviceRepository.save(device);

    void this.auditLogService.log(tenantId, {
      user_id: adminUser?.id,
      module: 'devices',
      action: AuditLogAction.UPDATE,
      entity_type: 'UserDevice',
      entity_id: device.id,
      entity_name: device.device_name,
      description: `تعديل تصنيف الجهاز (${device.device_name}) إلى ${device.is_company_device ? 'جهاز شركة' : 'جهاز شخصي'}`,
      old_values: { is_company_device: oldVal },
      new_values: { is_company_device: device.is_company_device },
    });

    return saved;
  }

  async renameDevice(
    tenantId: string,
    id: string,
    deviceName: string,
    adminUser?: User,
  ): Promise<UserDevice> {
    const device = await this.userDeviceRepository.findOne({
      where: { id, tenant_id: tenantId },
      relations: { user: true },
    });

    if (!device) {
      throw new NotFoundException('الجهاز غير موجود');
    }

    const oldName = device.device_name;
    device.device_name = deviceName.trim();
    const saved = await this.userDeviceRepository.save(device);

    void this.auditLogService.log(tenantId, {
      user_id: adminUser?.id,
      module: 'devices',
      action: AuditLogAction.UPDATE,
      entity_type: 'UserDevice',
      entity_id: device.id,
      entity_name: saved.device_name,
      description: `تعديل اسم الجهاز من "${oldName}" إلى "${saved.device_name}"`,
      old_values: { device_name: oldName },
      new_values: { device_name: saved.device_name },
    });

    return saved;
  }

  private async notifyAdminsNewDevice(
    tenantId: string,
    user: User,
    device: UserDevice,
  ): Promise<void> {
    try {
      const admins = await this.userRepository.find({
        where: {
          tenant_id: tenantId,
          role: UserRole.ADMIN,
        },
        select: { id: true, name: true, email: true },
      });

      for (const admin of admins) {
        await this.notificationsService.create(tenantId, {
          user_id: admin.id,
          title: `طلب اعتماد جهاز: ${user.name}`,
          description: `طلب الموظف ${user.name} تسجيل الدخول من جهاز جديد (${device.device_name} - ${device.browser || ''} / ${device.os || ''}).`,
          category: NotificationCategory.SYSTEM,
          is_important: true,
          reference_type: 'device_request',
          reference_id: device.id,
        });
      }
    } catch {
      // Non-blocking notification delivery
    }
  }
}
