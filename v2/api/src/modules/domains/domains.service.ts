import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { acrossDomains, In, InjectRepository, Repository } from '../../database';
import { fileStore } from '../../common/storage';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { Conversation } from '../inbox/entities/conversation.entity';
import { SessionService } from '../session/session.service';
import { imageExtension } from '../../common/utils/image.util';
import { removeLogo, storeLogo } from '../../common/utils/logo.util';
import { EmailMailbox } from '../emails/entities/email.entities';
import { User, UserRole } from '../users/entities/user.entity';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import {
  CreateDomainDto, CreateServiceDto, DomainInvoiceDto, MemberAccessDto, UpdateDomainDto, UpdateServiceDto, UserDomainDto,
} from './dto/domain.dto';
import { DomainMember } from './entities/domain-member.entity';
import { Domain } from './entities/domain.entity';
import { Service, ServiceType } from './entities/service.entity';

const byOrder = { sort_order: 'ASC', name: 'ASC' } as const;

@Injectable()
export class DomainsService {
  constructor(
    @InjectRepository(Domain) private readonly domains: Repository<Domain>,
    @InjectRepository(Service) private readonly services: Repository<Service>,
    @InjectRepository(DomainMember) private readonly members: Repository<DomainMember>,
    @InjectRepository(WhatsappAccount) private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    private readonly sessions: SessionService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ---------------------------------------------------------------- Rules used by other modules

  /** The domain of a new lead or order: the one asked for or, for a user of a single domain, that one. */
  async forNewRecord(tenantId: string, domainId?: string | null): Promise<string> {
    if (domainId) {
      const domain = await this.domains.findOne({ where: { id: domainId, tenant_id: tenantId } });
      if (!domain) throw new BadRequestException('المجال المحدد غير متاح لك');
      if (!domain.is_active) throw new BadRequestException(`المجال "${domain.name}" متوقف ولا يقبل سجلات جديدة`);
      return domain.id;
    }
    const available = await this.domains.find({ where: { tenant_id: tenantId, is_active: true }, take: 2 });
    if (available.length === 1) return available[0].id;
    throw new BadRequestException(
      available.length ? 'يرجى اختيار المجال' : 'لا يوجد مجال متاح لك؛ يرجى مراجعة مدير النظام',
    );
  }

  /** Which of these users can work in the domain. */
  async membersAmong(tenantId: string, domainId: string, userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const [admins, members] = await Promise.all([
      this.users.find({
        where: { tenant_id: tenantId, id: In(userIds), role: UserRole.ADMIN },
        select: { id: true },
      }),
      this.members.find({ where: { tenant_id: tenantId, domain_id: domainId, user_id: In(userIds) } }),
    ]);
    return new Set([...admins.map(({ id }) => id), ...members.map(({ user_id }) => user_id)]);
  }

  /** Work is not given to people who could not see it. */
  async assertMember(tenantId: string, domainId: string, userId: string | null | undefined): Promise<void> {
    if (userId && !(await this.membersAmong(tenantId, domainId, [userId])).has(userId))
      throw new BadRequestException('الموظف المحدد ليس عضواً في هذا المجال');
  }

  // ---------------------------------------------------------------- Domains

  /** The domains the current user may work in, with their services and the users work can be given to. */
  async findAll(tenantId: string): Promise<(Domain & { member_ids: string[] })[]> {
    const [domains, members] = await Promise.all([
      this.domains.find({
        where: { tenant_id: tenantId },
        relations: { services: true },
        order: { ...byOrder, services: byOrder },
      }),
      this.members.find({ where: { tenant_id: tenantId } }),
    ]);
    return domains.map((domain) => ({
      ...domain,
      member_ids: members.filter(({ domain_id }) => domain_id === domain.id).map(({ user_id }) => user_id),
    }));
  }

  /** A domain with its services, numbers and members, for its settings page. */
  async findDetails(tenantId: string, id: string) {
    const domain = await this.find(tenantId, id);
    const [services, { accounts, conversations }, members] = await Promise.all([
      this.services.find({ where: { tenant_id: tenantId, domain_id: id }, order: byOrder }),
      this.accountsOf(tenantId, id),
      this.members.find({ where: { tenant_id: tenantId, domain_id: id }, relations: { user: true } }),
    ]);
    return {
      ...domain,
      services,
      accounts: accounts.map(({ id: accountId, name, phone_number, status, connection, is_default, domain_id }) => ({
        id: accountId, name, phone_number, status, connection, is_default, moved: domain_id !== id,
        conversations: conversations.get(accountId) ?? 0,
      })),
      members: members
        .map(({ user, user_id, all_accounts, account_ids }) => ({
          user_id, all_accounts, account_ids, name: user.name, role: user.role, is_active: user.is_active,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    };
  }

  async create(tenantId: string, dto: CreateDomainDto, actorId: string): Promise<Domain> {
    await this.assertNameIsFree(tenantId, dto.name);
    const domain = await this.domains.save(this.domains.create({ ...dto, tenant_id: tenantId }));
    this.record(tenantId, actorId, AuditLogAction.CREATE, domain, `إضافة المجال (${domain.name})`);
    return domain;
  }

  async update(tenantId: string, id: string, dto: UpdateDomainDto, actorId: string): Promise<Domain> {
    const domain = await this.find(tenantId, id);
    if (dto.name) await this.assertNameIsFree(tenantId, dto.name, id);
    Object.assign(domain, dto);
    await this.domains.save(domain);
    this.record(tenantId, actorId, AuditLogAction.UPDATE, domain, `تعديل المجال (${domain.name})`, dto);
    return domain;
  }

  /** Only an unused domain can be deleted; one with data is stopped instead. */
  async remove(tenantId: string, id: string, actorId: string): Promise<void> {
    const domain = await this.find(tenantId, id);
    const members = await this.members.find({ where: { tenant_id: tenantId, domain_id: id } });
    try {
      await this.domains.delete({ id, tenant_id: tenantId });
    } catch (error) {
      if (error instanceof ConflictException)
        throw new ConflictException('لا يمكن حذف مجال له أرقام أو عملاء أو طلبات أو سجلات في الدليل أو صناديق بريد؛ يمكنك إيقافه بدلاً من ذلك');
      throw error;
    }
    await this.deleteImage(domain);
    await removeLogo(domain.invoice_logo_url);
    this.sessions.accessChanged(members.map(({ user_id }) => user_id));
    this.record(tenantId, actorId, AuditLogAction.DELETE, domain, `حذف المجال (${domain.name})`);
  }

  async setImage(tenantId: string, id: string, content: Buffer): Promise<Domain> {
    const domain = await this.find(tenantId, id);
    const extension = imageExtension(content);
    if (!extension) throw new BadRequestException('الصورة يجب أن تكون بصيغة PNG أو JPG أو WEBP');
    const name = `${randomUUID()}${extension}`;
    await fileStore().write(`domains/${name}`, content);
    await this.deleteImage(domain);
    domain.image_url = `/domains/images/${name}`;
    return this.domains.save(domain);
  }

  /** The stored file of an image. */
  imageFile(name: string): string {
    if (!/^[0-9a-f-]{36}\.(png|jpg|webp)$/.test(name)) throw new NotFoundException('الصورة غير موجودة');
    return `domains/${name}`;
  }

  // ---------------------------------------------------------------- Invoices

  /** The domain of an order, for its invoice. */
  async forInvoice(tenantId: string, id: string): Promise<Domain> {
    return this.find(tenantId, id);
  }

  async setInvoice(tenantId: string, id: string, dto: DomainInvoiceDto, actorId: string): Promise<Domain> {
    const domain = await this.find(tenantId, id);
    const { invoice_mailbox_id } = dto;
    const where = { id: invoice_mailbox_id ?? undefined, tenant_id: tenantId };
    if (invoice_mailbox_id && !(await acrossDomains(() => this.mailboxes.findOne({ where }))))
      throw new BadRequestException('صندوق البريد المحدد غير موجود');
    const values = Object.fromEntries(Object.entries(dto).map(([key, value]) => [key, value || null]));
    Object.assign(domain, values);
    await this.domains.save(domain);
    this.record(tenantId, actorId, AuditLogAction.UPDATE, domain, `تعديل بيانات فاتورة المجال (${domain.name})`, values);
    return domain;
  }

  /** Null for the logo of the company. */
  async setInvoiceLogo(tenantId: string, id: string, content: Buffer | null, actorId: string): Promise<Domain> {
    const domain = await this.find(tenantId, id);
    const old = domain.invoice_logo_url;
    domain.invoice_logo_url = content && (await storeLogo(content));
    await this.domains.save(domain);
    await removeLogo(old);
    this.record(tenantId, actorId, AuditLogAction.UPDATE, domain, `${content ? 'تغيير' : 'إزالة'} شعار فاتورة المجال (${domain.name})`);
    return domain;
  }

  // ---------------------------------------------------------------- Services

  async addService(tenantId: string, domainId: string, dto: CreateServiceDto, actorId: string): Promise<Service> {
    const domain = await this.find(tenantId, domainId);
    await this.assertServiceNameIsFree(tenantId, domainId, dto.name);
    const service = this.services.create({ ...dto, tenant_id: tenantId, domain_id: domainId });
    this.settlePeriod(service);
    await this.services.save(service);
    this.record(tenantId, actorId, AuditLogAction.CREATE, domain, `إضافة الخدمة (${service.name}) إلى ${domain.name}`);
    return service;
  }

  async updateService(
    tenantId: string, domainId: string, id: string, dto: UpdateServiceDto, actorId: string,
  ): Promise<Service> {
    const domain = await this.find(tenantId, domainId);
    const service = await this.findService(tenantId, domainId, id);
    if (dto.name) await this.assertServiceNameIsFree(tenantId, domainId, dto.name, id);
    Object.assign(service, dto);
    this.settlePeriod(service);
    await this.services.save(service);
    this.record(tenantId, actorId, AuditLogAction.UPDATE, domain, `تعديل الخدمة (${service.name}) في ${domain.name}`, dto);
    return service;
  }

  async removeService(tenantId: string, domainId: string, id: string, actorId: string): Promise<void> {
    const domain = await this.find(tenantId, domainId);
    const service = await this.findService(tenantId, domainId, id);
    try {
      await this.services.delete({ id, tenant_id: tenantId });
    } catch (error) {
      if (error instanceof ConflictException)
        throw new ConflictException('لا يمكن حذف خدمة مرتبطة بعملاء أو طلبات؛ يمكنك إيقافها بدلاً من ذلك');
      throw error;
    }
    this.record(tenantId, actorId, AuditLogAction.DELETE, domain, `حذف الخدمة (${service.name}) من ${domain.name}`);
  }

  // ---------------------------------------------------------------- Members

  async domainsOfUser(tenantId: string, userId: string): Promise<UserDomainDto[]> {
    await this.findUser(tenantId, userId);
    const members = await this.members.find({ where: { tenant_id: tenantId, user_id: userId } });
    return members.map(({ domain_id, all_accounts, account_ids }) => ({ domain_id, all_accounts, account_ids }));
  }

  async setMember(
    tenantId: string, domainId: string, userId: string, access: MemberAccessDto, actorId: string,
  ): Promise<DomainMember> {
    const domain = await this.find(tenantId, domainId);
    const user = await this.findUser(tenantId, userId);
    const member = await this.members.transaction(() => this.storeMember(tenantId, domainId, userId, access));
    this.sessions.accessChanged([userId]);
    this.record(tenantId, actorId, AuditLogAction.ASSIGN, domain, `تحديد صلاحية ${user.name} في المجال ${domain.name}`, {
      user_id: userId, all_accounts: member.all_accounts, account_ids: member.account_ids,
    });
    return member;
  }

  async removeMember(tenantId: string, domainId: string, userId: string, actorId: string): Promise<void> {
    const domain = await this.find(tenantId, domainId);
    const user = await this.findUser(tenantId, userId);
    const { affected } = await this.members.delete({ tenant_id: tenantId, domain_id: domainId, user_id: userId });
    if (!affected) throw new NotFoundException('المستخدم ليس عضواً في هذا المجال');
    this.sessions.accessChanged([userId]);
    this.record(tenantId, actorId, AuditLogAction.ASSIGN, domain, `إزالة ${user.name} من المجال ${domain.name}`);
  }

  /** Replaces all domains of a user. */
  async setUserDomains(tenantId: string, userId: string, list: UserDomainDto[], actorId: string): Promise<UserDomainDto[]> {
    const user = await this.findUser(tenantId, userId);
    for (const { domain_id } of list) await this.find(tenantId, domain_id);
    await this.members.transaction(async () => {
      const kept = new Set(list.map(({ domain_id }) => domain_id));
      const current = await this.members.find({ where: { tenant_id: tenantId, user_id: userId } });
      await this.members.remove(current.filter(({ domain_id }) => !kept.has(domain_id)));
      for (const { domain_id, ...access } of list) await this.storeMember(tenantId, domain_id, userId, access);
    });
    this.sessions.accessChanged([userId]);
    void this.auditLog.log(tenantId, {
      user_id: actorId, module: 'domains', action: AuditLogAction.ASSIGN, entity_type: 'user',
      entity_id: userId, entity_name: user.name, description: `تحديد مجالات المستخدم (${user.name})`, new_values: { domains: list },
    });
    return this.domainsOfUser(tenantId, userId);
  }

  private async storeMember(
    tenantId: string, domainId: string, userId: string, { all_accounts = false, account_ids = [] }: MemberAccessDto,
  ): Promise<DomainMember> {
    const known = new Set((await this.accountsOf(tenantId, domainId)).accounts.map(({ id }) => id));
    if (!all_accounts && account_ids.some((id) => !known.has(id)))
      throw new BadRequestException('أحد الأرقام المحددة لا يتبع هذا المجال');
    const key = { tenant_id: tenantId, domain_id: domainId, user_id: userId };
    const member = (await this.members.findOne({ where: key })) ?? this.members.create(key);
    member.all_accounts = all_accounts;
    member.account_ids = all_accounts ? [] : account_ids;
    return this.members.save(member);
  }

  /** The numbers of the domain, and moved ones whose older conversations stayed here, with how many each has here. */
  private async accountsOf(tenantId: string, domainId: string) {
    const used = await this.conversations.aggregate<{ _id: string; count: number }>(
      { tenant_id: tenantId, domain_id: domainId },
      [{ $group: { _id: '$whatsapp_account_id', count: { $sum: 1 } } }],
    );
    const accounts = await this.accounts.find({
      where: { tenant_id: tenantId, or: [{ domain_id: domainId }, { id: In(used.map(({ _id }) => _id)) }] },
      order: { is_default: 'DESC', name: 'ASC' },
    });
    return { accounts, conversations: new Map(used.map(({ _id, count }) => [_id, count])) };
  }

  private async find(tenantId: string, id: string): Promise<Domain> {
    const domain = await this.domains.findOne({ where: { id, tenant_id: tenantId } });
    if (!domain) throw new NotFoundException('المجال غير موجود');
    return domain;
  }

  private async findService(tenantId: string, domainId: string, id: string): Promise<Service> {
    const service = await this.services.findOne({ where: { id, tenant_id: tenantId, domain_id: domainId } });
    if (!service) throw new NotFoundException('الخدمة غير موجودة');
    return service;
  }

  private async findUser(tenantId: string, id: string): Promise<User> {
    const user = await this.users.findOne({ where: { id, tenant_id: tenantId } });
    if (!user) throw new NotFoundException('المستخدم غير موجود');
    return user;
  }

  private async assertNameIsFree(tenantId: string, name: string, exceptId?: string): Promise<void> {
    const other = await acrossDomains(() => this.domains.findOne({ where: { tenant_id: tenantId, name } }));
    if (other && other.id !== exceptId) throw new ConflictException('يوجد مجال آخر بهذا الاسم');
  }

  private async assertServiceNameIsFree(tenantId: string, domain_id: string, name: string, exceptId?: string): Promise<void> {
    const other = await this.services.findOne({ where: { tenant_id: tenantId, domain_id, name } });
    if (other && other.id !== exceptId) throw new ConflictException('توجد خدمة أخرى بهذا الاسم في المجال');
  }

  private settlePeriod(service: Service): void {
    if (service.type !== ServiceType.RECURRING) service.duration_months = null;
    else if (!service.duration_months) throw new BadRequestException('مدة الخدمة المتجددة مطلوبة');
    if (service.default_price != null && !service.currency) throw new BadRequestException('عملة السعر مطلوبة');
  }

  private async deleteImage(domain: Domain): Promise<void> {
    if (!domain.image_url) return;
    await fileStore().remove(`domains/${path.basename(domain.image_url)}`);
  }

  private record(
    tenantId: string, actorId: string, action: AuditLogAction, domain: Domain, description: string, new_values?: object,
  ): void {
    void this.auditLog.log(tenantId, {
      user_id: actorId, module: 'domains', action, entity_type: 'domain', entity_id: domain.id,
      entity_name: domain.name, domain_id: domain.id, description, new_values,
    });
  }
}
