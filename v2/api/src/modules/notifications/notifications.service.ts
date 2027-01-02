import { Injectable, NotFoundException } from '@nestjs/common';
import { In, InjectRepository, Not, Repository, Where } from '../../database';
import { Notification, NotificationStatus } from './entities/notification.entity';
import { DeviceToken } from './entities/device-token.entity';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { SearchNotificationsDto } from './dto/search-notifications.dto';
import { RegisterDeviceTokenDto } from './dto/register-device-token.dto';
import { FcmService } from './fcm.service';
import { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';

/** Notices about other employees. Someone who is no longer an administrator does not see those received before. */
const ADMIN_REFERENCES = ['absence', 'device_request'];

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(DeviceToken)
    private readonly deviceTokenRepository: Repository<DeviceToken>,
    private readonly fcmService: FcmService,
  ) {}

  async create(tenantId: string, createDto: CreateNotificationDto & { domain_id?: string }): Promise<Notification> {
    const notification = this.notificationRepository.create({
      ...createDto,
      tenant_id: tenantId,
    });
    const saved = await this.notificationRepository.save(notification);

    // Trigger FCM Push Notification
    this.fcmService.sendToUser(tenantId, saved.user_id, {
      title: saved.title,
      body: saved.description || '',
      data: {
        notificationId: saved.id,
        category: saved.category,
        referenceType: saved.reference_type || '',
        referenceId: saved.reference_id || '',
      },
    }).catch(() => {});

    return saved;
  }

  async findForUser(tenantId: string, user: Pick<SessionUser, 'id' | 'role'>, searchDto: SearchNotificationsDto): Promise<Notification[]> {
    const where: Where<Notification> = { tenant_id: tenantId, user_id: user.id };
    if (user.role !== UserRole.ADMIN) where.reference_type = Not(In(ADMIN_REFERENCES));
    if (searchDto.status) where.status = searchDto.status;
    if (searchDto.category) where.category = searchDto.category;

    return this.notificationRepository.find({ where, order: { created_at: 'DESC' } });
  }

  async findOne(tenantId: string, userId: string, id: string): Promise<Notification> {
    const notification = await this.notificationRepository.findOne({
      where: { id, tenant_id: tenantId, user_id: userId },
    });

    if (!notification) {
      throw new NotFoundException(`Notification with ID ${id} not found`);
    }

    return notification;
  }

  async markAsRead(tenantId: string, userId: string, id: string): Promise<Notification> {
    const notification = await this.findOne(tenantId, userId, id);
    notification.status = NotificationStatus.READ;
    return this.notificationRepository.save(notification);
  }

  async markAllAsRead(tenantId: string, userId: string): Promise<void> {
    await this.notificationRepository.update(
      { tenant_id: tenantId, user_id: userId, status: NotificationStatus.UNREAD },
      { status: NotificationStatus.READ },
    );
  }

  /** The user dealt with what these notifications are about. */
  async markReferenceRead(tenant_id: string, user_id: string, reference_type: string, reference_id: string): Promise<void> {
    await this.notificationRepository.update({ tenant_id, user_id, reference_type, reference_id }, { status: NotificationStatus.READ });
  }

  /** Takes back the notifications about a record, from everyone or from these users. */
  async removeReference(tenant_id: string, reference_type: string, reference_id: string, userIds?: string[]): Promise<void> {
    await this.notificationRepository.delete({
      tenant_id, reference_type, reference_id, ...(userIds ? { user_id: In(userIds) } : {}),
    });
  }

  async registerDeviceToken(
    tenantId: string,
    userId: string,
    dto: RegisterDeviceTokenDto,
  ): Promise<DeviceToken> {
    const existing = await this.deviceTokenRepository.findOne({
      where: {
        tenant_id: tenantId,
        token: dto.token,
      },
    });

    if (existing) {
      existing.user_id = userId;
      existing.platform = dto.platform || existing.platform || 'android';
      existing.is_active = true;
      return this.deviceTokenRepository.save(existing);
    }

    const newDeviceToken = this.deviceTokenRepository.create({
      tenant_id: tenantId,
      user_id: userId,
      token: dto.token,
      platform: dto.platform || 'android',
      is_active: true,
    });

    return this.deviceTokenRepository.save(newDeviceToken);
  }

  async removeDeviceToken(
    tenantId: string,
    userId: string,
    token: string,
  ): Promise<void> {
    await this.deviceTokenRepository.update(
      {
        tenant_id: tenantId,
        user_id: userId,
        token,
      },
      { is_active: false },
    );
  }
}
