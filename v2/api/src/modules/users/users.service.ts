import { isDeepStrictEqual } from 'node:util';
import { Injectable, NotFoundException, ConflictException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { In, InjectRepository, MoreThanOrEqual, Not, Repository, runAsSystem, runAsTenant, Where } from '../../database';
import { User, UserRole, type WorkingHours } from './entities/user.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { LeadQueueItem, QueueStatus } from '../leads/entities/lead-queue-item.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Notification, NotificationCategory, NotificationStatus } from '../notifications/entities/notification.entity';
import { AuditLog, AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import { SessionService } from '../session/session.service';
import { AuditLogService } from '../audit-log/audit-log.service';
import { hashPassword } from '../../common/utils/password.util';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ReassignDataDto, ReassignLeadsScope, ReassignOrdersScope } from './dto/reassign-data.dto';

export interface UserWorkloadStats {
  user_id: string;
  user_name: string;
  user_role: string;
  total_leads: number;
  open_leads: number;
  total_orders: number;
  active_orders: number;
}

export interface ReassignDataResult {
  success: boolean;
  from_user_name: string;
  to_user_name: string;
  reassigned_leads_count: number;
  reassigned_orders_count: number;
  message: string;
}

/** Orders that still need work, or whose services still have to be renewed. */
const runningOrders = (): Where<Order> => ({
  or: [
    { status: In([OrderStatus.NEW, OrderStatus.IN_PROGRESS]) },
    { status: OrderStatus.COMPLETED, renewed_by_id: null, expires_at: MoreThanOrEqual(new Date()) },
  ],
});

function checkHours({ working_hours }: { working_hours?: WorkingHours | null }): void {
  if (working_hours && working_hours.start_time === working_hours.end_time)
    throw new BadRequestException('وقت نهاية الدوام يجب أن يختلف عن وقت بدايته');
}

/** Values from the database and from a request differ in their classes only. */
const plain = (value: unknown): unknown => value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Lead)
    private leadRepository: Repository<Lead>,
    @InjectRepository(Order)
    private orderRepository: Repository<Order>,
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(AuditLog)
    private auditLogRepository: Repository<AuditLog>,
    private readonly auditLogService: AuditLogService,
    private readonly domainsService: DomainsService,
    private readonly sessions: SessionService,
    @InjectRepository(LeadQueueItem)
    private readonly queueRepository: Repository<LeadQueueItem>,
  ) {}

  /** Searches every company: at sign-in the email is all that is known. */
  async findByEmail(email: string): Promise<User | null> {
    return runAsSystem(() => this.usersRepository.findOne({ where: { email } }));
  }

  async findById(tenantId: string, id: string): Promise<User> {
    const user = await this.usersRepository.findOne({ where: { id, tenant_id: tenantId } });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  async findAllByTenant(tenantId: string, currentUser?: any): Promise<User[]> {
    const where: Where<User> = { tenant_id: tenantId };
    if (currentUser && currentUser.role?.toLowerCase() === 'sales_supervisor') {
      const supervisorId = currentUser.userId || currentUser.id;
      where.or = [{ supervisor_id: supervisorId }, { id: supervisorId }];
    }

    const users = await this.usersRepository.find({
      where,
      relations: { supervisor: true },
      order: { name: 'ASC' },
    });

    // Sanitize output for sales_rep to prevent leaking private contact details / emails
    if (currentUser && currentUser.role?.toLowerCase() === 'sales_rep') {
      return users.map(u => ({
        id: u.id,
        name: u.name,
        role: u.role,
        is_active: u.is_active,
      } as unknown as User));
    }

    return users;
  }

  async findAllSupervisors(tenantId: string): Promise<User[]> {
    return this.usersRepository.find({
      where: { tenant_id: tenantId, role: UserRole.SALES_SUPERVISOR, is_active: true },
      order: { name: 'ASC' },
    });
  }

  async getSupervisedTeamUserIds(tenantId: string, supervisorId: string): Promise<string[]> {
    const team = await this.usersRepository.find({
      where: { tenant_id: tenantId, supervisor_id: supervisorId },
      select: { id: true },
    });
    return [supervisorId, ...team.map((m) => m.id)];
  }

  /** Stores the password the way v2 does, for a user brought over from the earlier system. */
  async renewHash({ id, tenant_id, password_hash }: User, password: string): Promise<void> {
    await runAsTenant(tenant_id, async () =>
      this.usersRepository.update({ id, tenant_id, password_hash }, { password_hash: await hashPassword(password) }));
  }

  async create(tenantId: string, createUserDto: CreateUserDto): Promise<User> {
    const existing = await this.findByEmail(createUserDto.email);
    if (existing) {
      throw new ConflictException('Email already in use');
    }
    checkHours(createUserDto);

    const password_hash = await hashPassword(createUserDto.password);

    const user = this.usersRepository.create({
      ...createUserDto,
      password_hash,
      tenant_id: tenantId,
    });
    const savedUser = await this.usersRepository.save(user);

    void this.auditLogService.log(
      tenantId,
      {
        action: AuditLogAction.CREATE,
        entity_type: 'user',
        entity_id: savedUser.id,
        entity_name: savedUser.name,
        module: 'users',
        description: `تم إضافة مستخدم جديد للنظام (${savedUser.name}) بدور ${savedUser.role}`,
        new_values: {
          name: savedUser.name,
          email: savedUser.email,
          role: savedUser.role,
          supervisor_id: savedUser.supervisor_id,
          ...(savedUser.working_hours && { working_hours: savedUser.working_hours }),
        },
      },
    );

    return savedUser;
  }

  async updateUser(tenantId: string, id: string, updateUserDto: UpdateUserDto): Promise<User> {
    checkHours(updateUserDto);
    const user = await this.findById(tenantId, id);
    const oldSnapshot: Record<string, any> = {
      name: user.name,
      email: user.email,
      role: user.role,
      supervisor_id: user.supervisor_id,
      working_hours: user.working_hours,
    };

    Object.assign(user, updateUserDto);
    const savedUser = await this.usersRepository.save(user);
    this.sessions.accessChanged([id]);

    const changedOld: Record<string, any> = {};
    const changedNew: Record<string, any> = {};
    for (const key of Object.keys(oldSnapshot)) {
      if (!isDeepStrictEqual(plain(oldSnapshot[key]), plain((savedUser as any)[key]))) {
        changedOld[key] = oldSnapshot[key];
        changedNew[key] = (savedUser as any)[key];
      }
    }

    if (Object.keys(changedNew).length > 0) {
      void this.auditLogService.log(
        tenantId,
        {
          action: AuditLogAction.UPDATE,
          entity_type: 'user',
          entity_id: savedUser.id,
          entity_name: savedUser.name,
          module: 'users',
          description: `تم تحديث بيانات المستخدم (${savedUser.name})`,
          old_values: changedOld,
          new_values: changedNew,
        },
      );
    }

    return savedUser;
  }

  async setActiveStatus(tenantId: string, id: string, is_active: boolean): Promise<User> {
    const user = await this.findById(tenantId, id);
    const oldStatus = user.is_active;
    user.is_active = is_active;
    const saved = await this.usersRepository.save(user);
    this.sessions.accessChanged([id]);

    void this.auditLogService.log(
      tenantId,
      {
        action: AuditLogAction.STATUS_CHANGE,
        entity_type: 'user',
        entity_id: saved.id,
        entity_name: saved.name,
        module: 'users',
        description: is_active
          ? `تم تفعيل حساب المستخدم (${saved.name})`
          : `تم تعطيل حساب المستخدم (${saved.name})`,
        old_values: { is_active: oldStatus },
        new_values: { is_active: is_active },
      },
    );

    return saved;
  }

  async deleteUser(tenantId: string, id: string): Promise<void> {
    const user = await this.findById(tenantId, id);

    // The entities say what becomes of the leads, orders, notifications and other records of this user.
    const result = await this.usersRepository.delete({ id, tenant_id: tenantId });
    if (result.affected === 0) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    this.sessions.accessChanged([id]);

    void this.auditLogService.log(
      tenantId,
      {
        action: AuditLogAction.DELETE,
        entity_type: 'user',
        entity_id: id,
        entity_name: user.name,
        module: 'users',
        description: `تم حذف المستخدم (${user.name}) من النظام`,
      },
    );
  }

  async resetPassword(tenantId: string, id: string, newPassword: string): Promise<{ success: boolean; message: string }> {
    const user = await this.findById(tenantId, id);
    if (!newPassword || newPassword.trim().length < 6) {
      throw new BadRequestException('كلمة المرور يجب أن لا تقل عن 6 أحرف');
    }
    user.password_hash = await hashPassword(newPassword.trim());
    await this.usersRepository.save(user);

    void this.auditLogService.log(tenantId, {
      action: AuditLogAction.UPDATE,
      entity_type: 'user',
      entity_id: id,
      entity_name: user.name,
      module: 'users',
      description: `تمت إعادة تعيين كلمة المرور للمستخدم (${user.name}) مباشرة بواسطة المسؤول`,
    });

    return { success: true, message: `تمت إعادة تعيين كلمة المرور بنجاح للمستخدم ${user.name}` };
  }

  async getUserWorkloadStats(tenantId: string, userId: string): Promise<UserWorkloadStats> {
    const user = await this.usersRepository.findOne({
      where: { id: userId, tenant_id: tenantId },
    });
    if (!user) {
      throw new NotFoundException(`المستخدم ذو المعرف ${userId} غير موجود`);
    }

    const totalLeads = await this.leadRepository.count({
      where: { tenant_id: tenantId, assigned_to: userId },
    });

    const openLeads = await this.leadRepository.count({
      where: {
        tenant_id: tenantId,
        assigned_to: userId,
        stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
      },
    });

    const totalOrders = await this.orderRepository.count({
      where: { tenant_id: tenantId, assigned_to: userId },
    });

    const activeOrders = await this.orderRepository.count({
      where: {
        tenant_id: tenantId,
        assigned_to: userId,
        ...runningOrders(),
      },
    });

    return {
      user_id: user.id,
      user_name: user.name,
      user_role: user.role,
      total_leads: totalLeads,
      open_leads: openLeads,
      total_orders: totalOrders,
      active_orders: activeOrders,
    };
  }

  async reassignUserData(
    tenantId: string,
    dto: ReassignDataDto,
    currentUser?: any,
  ): Promise<ReassignDataResult> {
    if (dto.from_user_id === dto.to_user_id) {
      throw new BadRequestException('لا يمكن ترحيل البيانات لنفس الموظف');
    }

    const fromUser = await this.usersRepository.findOne({
      where: { id: dto.from_user_id, tenant_id: tenantId },
    });
    if (!fromUser) {
      throw new NotFoundException('الموظف المصدر غير موجود');
    }

    const toUser = await this.usersRepository.findOne({
      where: { id: dto.to_user_id, tenant_id: tenantId },
    });
    if (!toUser) {
      throw new NotFoundException('الموظف المستهدف غير موجود');
    }

    // Role boundary: Supervisor can only reassign between members of their own team
    const adminUserId = currentUser ? (currentUser.userId || currentUser.id) : undefined;
    if (currentUser && currentUser.role?.toLowerCase() === 'sales_supervisor') {
      const supervisorId = currentUser.userId || currentUser.id;
      const teamIds = await this.getSupervisedTeamUserIds(tenantId, supervisorId);
      if (!teamIds.includes(fromUser.id) || !teamIds.includes(toUser.id)) {
        throw new ForbiddenException('لا يمكنك ترحيل البيانات إلا بين أعضاء فريقك فقط');
      }
    }

    const leadsToMove: Where<Lead> = { tenant_id: tenantId, assigned_to: dto.from_user_id };
    if (dto.leads_scope !== ReassignLeadsScope.ALL)
      leadsToMove.stage = Not(In([LeadStage.CONVERTED, LeadStage.CLOSED]));
    const ordersToMove: Where<Order> = { tenant_id: tenantId, assigned_to: dto.from_user_id };
    if (dto.orders_scope !== ReassignOrdersScope.ALL)
      Object.assign(ordersToMove, runningOrders());

    // Numbers of the current batch and those that wait for their turn.
    const numbersToMove: Where<LeadQueueItem> = {
      tenant_id: tenantId, user_id: dto.from_user_id, status: In([QueueStatus.OPEN, QueueStatus.WAITING]),
    };

    // The new employee must be able to see all of it.
    const byDomain = [{ $group: { _id: '$domain_id' } }];
    const domains = await Promise.all([
      dto.reassign_leads === false ? [] : this.leadRepository.aggregate<{ _id: string }>(leadsToMove, byDomain),
      dto.reassign_leads === false ? [] : this.queueRepository.aggregate<{ _id: string }>(numbersToMove, byDomain),
      dto.reassign_orders === false ? [] : this.orderRepository.aggregate<{ _id: string }>(ordersToMove, byDomain),
    ]);
    for (const domainId of new Set(domains.flat().map(({ _id }) => _id)))
      if (!(await this.domainsService.membersAmong(tenantId, domainId, [toUser.id])).size)
        throw new BadRequestException(`${toUser.name} ليس عضواً في كل المجالات التي تتبعها هذه البيانات`);

    let reassignedLeadsCount = 0;
    let reassignedOrdersCount = 0;
    let waitingCount = 0;

    // 1. Reassign Leads
    if (dto.reassign_leads !== false) {
      waitingCount = await this.queueRepository.count({ where: { ...numbersToMove, status: QueueStatus.WAITING } });
      await this.queueRepository.update(numbersToMove, { user_id: dto.to_user_id });
      const { affected } = await this.leadRepository.update(leadsToMove, { assigned_to: dto.to_user_id });
      reassignedLeadsCount = affected;
    }

    // 2. Reassign Orders
    if (dto.reassign_orders !== false) {
      const { affected } = await this.orderRepository.update(ordersToMove, { assigned_to: dto.to_user_id });
      reassignedOrdersCount = affected;
    }

    // 3. Send Notification to target user
    if (reassignedLeadsCount > 0 || reassignedOrdersCount > 0 || waitingCount > 0) {
      const parts: string[] = [];
      if (reassignedLeadsCount > 0) {
        parts.push(`${reassignedLeadsCount} عميل محتمل`);
      }
      if (reassignedOrdersCount > 0) {
        parts.push(`${reassignedOrdersCount} طلب`);
      }
      if (waitingCount > 0) parts.push(`${waitingCount} رقم منتظر في الدفعات`);
      const desc = `تم ترحيل وتعيين (${parts.join(' و ')}) من الموظف ${fromUser.name} لمتابعتها.`;

      const notification = this.notificationRepository.create({
        tenant_id: tenantId,
        user_id: toUser.id,
        title: 'تم تعيين مهام وبيانات جديدة لك',
        description: desc,
        category: NotificationCategory.TASKS,
        status: NotificationStatus.UNREAD,
        is_important: true,
        reference_type: 'reassignment',
        reference_id: fromUser.id,
      });
      await this.notificationRepository.save(notification);

      // 4. Audit Log
      void this.auditLogService.log(
        tenantId,
        {
          user_id: adminUserId,
          action: AuditLogAction.ASSIGN,
          entity_type: 'user_reassignment',
          entity_id: toUser.id,
          entity_name: toUser.name,
          module: 'users',
          description: `تم ترحيل ${reassignedLeadsCount} عميل و ${reassignedOrdersCount} طلب من ${fromUser.name} إلى ${toUser.name}`,
          old_values: {
            from_user_id: fromUser.id,
            from_user_name: fromUser.name,
          },
          new_values: {
            to_user_id: toUser.id,
            to_user_name: toUser.name,
            reassigned_leads_count: reassignedLeadsCount,
            reassigned_orders_count: reassignedOrdersCount,
            reassigned_waiting_count: waitingCount,
            leads_scope: dto.leads_scope || 'open_only',
            orders_scope: dto.orders_scope || 'active_only',
          },
        },
      );
    }

    return {
      success: true,
      from_user_name: fromUser.name,
      to_user_name: toUser.name,
      reassigned_leads_count: reassignedLeadsCount,
      reassigned_orders_count: reassignedOrdersCount,
      message: `تم بنجاح ترحيل ${reassignedLeadsCount} عميل محتمل و ${reassignedOrdersCount} طلب إلى ${toUser.name}`,
    };
  }
}
