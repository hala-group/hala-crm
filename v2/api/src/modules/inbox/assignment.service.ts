import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { NotificationCategory } from '../notifications/entities/notification.entity';
import { NotificationsService } from '../notifications/notifications.service';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import { AssigneeChoicesDto, AssigneeDto } from './dto/assign-conversation.dto';
import { Conversation } from './entities/conversation.entity';
import { InboxGateway } from './inbox.gateway';

/** The employee responsible for a conversation. This tells who should answer, not who may see it. */
@Injectable()
export class AssignmentService {
  constructor(
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(DomainMember) private readonly members: Repository<DomainMember>,
    private readonly notifications: NotificationsService,
    private readonly auditLog: AuditLogService,
    private readonly gateway: InboxGateway,
  ) {}

  async choices(tenantId: string, conversationId: string, user: SessionUser): Promise<AssigneeChoicesDto> {
    const conversation = await this.find(tenantId, conversationId);
    const users = await this.usersWithin(tenantId, user);
    if (!this.mayChange(conversation, users, user)) return { can_change: false, users: [] };
    const able = await this.ableToOpen(conversation, users);
    return {
      can_change: true,
      users: able.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    };
  }

  async assign(
    tenantId: string, conversationId: string, userId: string | null, user: SessionUser,
  ): Promise<{ id: string; assigned_to: string | null; assignee: AssigneeDto | null }> {
    const conversation = await this.find(tenantId, conversationId);
    const previous = conversation.assigned_to ?? null;
    const users = await this.usersWithin(tenantId, user);
    if (!this.mayChange(conversation, users, user)) throw new ForbiddenException('لا يمكنك تغيير مسؤول هذه المحادثة');
    const target = userId ? (await this.ableToOpen(conversation, users)).find(({ id }) => id === userId) : null;
    if (userId && !target) throw new BadRequestException('لا يمكن تعيين هذا الموظف مسؤولاً عن المحادثة');
    const assignee = target ? { id: target.id, name: target.name } : null;
    const answer = { id: conversation.id, assigned_to: userId, assignee };
    if (userId === previous) return answer;

    // Two employees may take the same conversation at the same moment.
    const { affected } = await this.conversations.update(
      { id: conversation.id, tenant_id: tenantId, assigned_to: previous as string }, { assigned_to: userId as string },
    );
    if (!affected) throw new ConflictException('تغيّر مسؤول المحادثة للتو، حدّث الصفحة وحاول مرة أخرى');

    const { customer, ...shown } = conversation;
    this.gateway.emitConversationUpdated({ ...shown, ...answer } as Conversation);
    const name = customer?.name || conversation.phone_number;
    void this.auditLog.log(tenantId, {
      user_id: user.userId, domain_id: conversation.domain_id, module: 'inbox', action: AuditLogAction.ASSIGN,
      entity_type: 'conversation', entity_id: conversation.id, entity_name: name,
      description: assignee ? `تعيين (${assignee.name}) مسؤولاً عن محادثة (${name})` : `إلغاء تعيين مسؤول محادثة (${name})`,
      old_values: { assigned_to: previous }, new_values: { assigned_to: userId },
    });
    if (userId && userId !== user.userId)
      void this.notifications.create(tenantId, {
        user_id: userId, domain_id: conversation.domain_id, category: NotificationCategory.MESSAGES, is_important: true,
        title: `أُسندت إليك محادثة: ${name}`, description: 'افتح المحادثة للاطلاع على آخر الرسائل والرد.',
        reference_type: 'conversation', reference_id: conversation.id,
      }).catch(() => undefined);
    return answer;
  }

  private async find(tenantId: string, id: string): Promise<Conversation> {
    const conversation = await this.conversations.findOne({
      where: { id, tenant_id: tenantId }, relations: { customer: true },
    });
    if (!conversation) throw new NotFoundException('المحادثة غير موجودة');
    return conversation;
  }

  /** The users this one decides for: everyone, the own team, or only themselves. */
  private async usersWithin(tenant_id: string, { userId, role }: SessionUser): Promise<User[]> {
    if (role === UserRole.ADMIN) return this.users.find({ where: { tenant_id } });
    if (role === UserRole.SALES_SUPERVISOR)
      return this.users.find({ where: [{ tenant_id, id: userId }, { tenant_id, supervisor_id: userId }] });
    return this.users.find({ where: { tenant_id, id: userId } });
  }

  private mayChange({ assigned_to }: Conversation, users: User[], { role }: SessionUser): boolean {
    return !assigned_to || role === UserRole.ADMIN || users.some(({ id }) => id === assigned_to);
  }

  private async ableToOpen({ tenant_id, domain_id, whatsapp_account_id }: Conversation, users: User[]): Promise<User[]> {
    const members = await this.members.find({ where: { tenant_id, domain_id } });
    const allowed = new Set(
      members
        .filter(({ all_accounts, account_ids }) => all_accounts || account_ids.includes(whatsapp_account_id))
        .map(({ user_id }) => user_id),
    );
    return users.filter(({ id, role, is_active }) => is_active && (role === UserRole.ADMIN || allowed.has(id)));
  }
}
