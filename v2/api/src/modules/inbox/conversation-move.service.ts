import { Injectable, NotFoundException } from '@nestjs/common';
import { acrossDomains, In, InjectRepository, Not, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { Customer } from '../customers/entities/customer.entity';
import { DomainMember } from '../domains/entities/domain-member.entity';
import { Domain } from '../domains/entities/domain.entity';
import { Notification } from '../notifications/entities/notification.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { Conversation } from './entities/conversation.entity';
import { InboxGateway } from './inbox.gateway';

/** Brings the earlier conversations of a number that moved to its present domain. */
@Injectable()
export class ConversationMoveService {
  constructor(
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(WhatsappAccount) private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Domain) private readonly domains: Repository<Domain>,
    @InjectRepository(DomainMember) private readonly members: Repository<DomainMember>,
    @InjectRepository(Notification) private readonly notifications: Repository<Notification>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly auditLog: AuditLogService,
    private readonly gateway: InboxGateway,
  ) {}

  /** `fromDomainId` leaves out conversations that stayed in other domains. The domain chosen in the top bar does not matter. */
  move(tenantId: string, accountId: string, actorId: string, fromDomainId?: string): Promise<{ moved: number }> {
    return acrossDomains(() => this.run(tenantId, accountId, actorId, fromDomainId));
  }

  private async run(tenant_id: string, accountId: string, actorId: string, fromDomainId?: string): Promise<{ moved: number }> {
    const { account, moved } = await this.conversations.transaction(async () => {
      const found = await this.accounts.findOne({ where: { id: accountId, tenant_id } });
      if (!found) throw new NotFoundException('رقم واتساب غير موجود');
      return { account: found, moved: await this.moveTo(found, fromDomainId) };
    });
    if (!moved.length) return { moved: 0 };

    const { domain_id, name } = account;
    const former = [...new Set(moved.map((conversation) => conversation.domain_id))];
    for (const id of [...former, domain_id])
      this.gateway.emitAccessChanged({ tenant_id, domain_id: id, whatsapp_account_id: accountId });
    const names = new Map((await this.domains.find({ where: { tenant_id, id: In([...former, domain_id]) } })).map((domain) => [domain.id, domain.name]));
    const from = former.map((id) => names.get(id)).join('، ');
    void this.auditLog.log(tenant_id, {
      user_id: actorId, module: 'whatsapp', action: AuditLogAction.UPDATE, entity_type: 'WhatsappAccount', domain_id,
      entity_id: accountId, entity_name: name,
      description: `نقل محادثات الرقم (${name}) من (${from}) إلى (${names.get(domain_id)})، وعددها ${moved.length}`,
      old_values: { domain: from }, new_values: { domain: names.get(domain_id), conversations: moved.length },
    });
    return { moved: moved.length };
  }

  /** The conversations as they were before. */
  private async moveTo({ id: accountId, tenant_id, domain_id }: WhatsappAccount, fromDomainId?: string): Promise<Conversation[]> {
    const found = await this.conversations.find({
      where: {
        tenant_id, whatsapp_account_id: accountId,
        domain_id: fromDomainId ? [Not(domain_id), In([fromDomainId])] : Not(domain_id),
      },
      select: { id: true, domain_id: true, customer_id: true },
    });
    if (!found.length) return [];
    const ids = found.map(({ id }) => id);
    // A lead belongs to the services of its domain and stays there.
    await this.conversations.update({ tenant_id, id: In(ids) }, { domain_id, lead_id: null as unknown as string });
    await this.conversations.update(
      { tenant_id, id: In(ids), assigned_to: Not(In(await this.whoCanOpen(tenant_id, domain_id, accountId))) },
      { assigned_to: null as unknown as string },
    );
    await this.notifications.update({ tenant_id, reference_type: 'conversation', reference_id: In(ids) }, { domain_id });
    const customerIds = [...new Set(found.flatMap(({ customer_id }) => customer_id ?? []))];
    await this.customers.model.updateMany({ tenant_id, _id: { $in: customerIds } }, { $addToSet: { domain_ids: domain_id } });
    const former = [...new Set(found.map((conversation) => conversation.domain_id))];
    await this.members.model.updateMany({ tenant_id, domain_id: { $in: former } }, { $pull: { account_ids: accountId } });
    return found;
  }

  private async whoCanOpen(tenant_id: string, domain_id: string, accountId: string): Promise<string[]> {
    const admins = await this.users.find({ where: { tenant_id, role: UserRole.ADMIN }, select: { id: true } });
    const members = await this.members.find({ where: { tenant_id, domain_id } });
    return [
      ...admins.map(({ id }) => id),
      ...members.filter(({ all_accounts, account_ids }) => all_accounts || account_ids.includes(accountId)).map(({ user_id }) => user_id),
    ];
  }
}
