import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository, Contains, In, Repository, Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import { DIRECTORIES } from './directory-kinds';
import { DirectoryAssignDto, DirectoryFilterDto, DirectorySearchDto, DirectorySelectionDto } from './dto/directory.dto';
import { DirectoryRecord } from './entities/directory-record.entity';

const MAX_SELECTION = 5000;
const NEWEST_FIRST = { updated_at: 'DESC' } as const;

@Injectable()
export class DirectoryService {
  constructor(
    @InjectRepository(DirectoryRecord) private readonly records: Repository<DirectoryRecord>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly domains: DomainsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** Sales employees see their own records; supervisors also those of their team and the ones nobody has. */
  async visibleTo(tenantId: string, user: SessionUser): Promise<Where<DirectoryRecord>> {
    const team = await this.teamOf(tenantId, user);
    if (!team) return { tenant_id: tenantId };
    return { tenant_id: tenantId, owner_id: In(user.role === UserRole.SALES_SUPERVISOR ? [...team, null] : team) };
  }

  async search(tenantId: string, dto: DirectorySearchDto, user: SessionUser) {
    const visible = await this.visibleTo(tenantId, user);
    const [[records, total], countries] = await Promise.all([
      this.records.findAndCount({
        where: { and: [visible, this.matching(dto, user)] },
        relations: { owner: true },
        order: NEWEST_FIRST,
        skip: (dto.page - 1) * dto.pageSize,
        take: dto.pageSize,
      }),
      this.records.aggregate<{ _id: string }>(
        { and: [visible, { kind: dto.kind, ...(dto.domain_id ? { domain_id: dto.domain_id } : {}) }] },
        [{ $match: { country: { $ne: null } } }, { $group: { _id: '$country' } }, { $limit: 300 }],
      ),
    ]);
    return {
      data: records.map(({ owner, ...record }) => ({ ...record, owner_name: owner?.name ?? null })),
      meta: { total, page: dto.page, pageSize: dto.pageSize, totalPages: Math.ceil(total / dto.pageSize) },
      countries: countries.map(({ _id }) => _id).sort((a, b) => a.localeCompare(b, 'ar')),
    };
  }

  /** Several owners take turns, in the order of the list. */
  async assign(tenantId: string, dto: DirectoryAssignDto, user: SessionUser): Promise<{ assigned: number }> {
    const assigned = await this.records.transaction(async () => {
      const records = await this.select(tenantId, dto, user);
      const domainIds = [...new Set(records.map(({ domain_id }) => domain_id))];
      for (const domainId of domainIds) await this.assertOwners(tenantId, domainId, dto.owner_ids, user);
      const owners = dto.owner_ids.length ? dto.owner_ids : [null];
      for (const [turn, owner_id] of owners.entries()) {
        const ids = records.filter((_, index) => index % owners.length === turn).map(({ id }) => id);
        if (ids.length) await this.records.update({ id: In(ids), tenant_id: tenantId }, { owner_id });
      }
      return records;
    });
    this.record(tenantId, user, dto, AuditLogAction.ASSIGN, assigned, dto.owner_ids.length ? 'إسناد' : 'إلغاء إسناد', {
      owner_ids: dto.owner_ids,
    });
    return { assigned: assigned.length };
  }

  /** Customers and conversations are records of their own and stay. */
  async remove(tenantId: string, dto: DirectorySelectionDto, user: SessionUser): Promise<{ deleted: number }> {
    const deleted = await this.records.transaction(async () => {
      const records = await this.select(tenantId, dto, user);
      await this.records.delete({ id: In(records.map(({ id }) => id)), tenant_id: tenantId });
      return records;
    });
    this.record(tenantId, user, dto, AuditLogAction.DELETE, deleted, 'حذف', { names: deleted.slice(0, 50).map(({ name }) => name) });
    return { deleted: deleted.length };
  }

  /** The employees must be able to open what they are given, and a supervisor only gives work to the own team. */
  async assertOwners(tenantId: string, domainId: string, ownerIds: string[], user: SessionUser): Promise<void> {
    if (!ownerIds.length) return;
    const team = await this.teamOf(tenantId, user);
    if (team && ownerIds.some((id) => !team.includes(id)))
      throw new ForbiddenException('يمكنك الإسناد لنفسك ولأعضاء فريقك فقط');
    const active = await this.users.count({
      where: {
        tenant_id: tenantId, id: In(ownerIds), is_active: true,
        role: In([UserRole.ADMIN, UserRole.SALES_SUPERVISOR, UserRole.SALES_REP]),
      },
    });
    const members = await this.domains.membersAmong(tenantId, domainId, ownerIds);
    if (active !== ownerIds.length || members.size !== ownerIds.length)
      throw new BadRequestException('يجب أن يكون كل موظف نشطاً في المبيعات وعضواً في مجال السجلات');
  }

  /** null = everyone. */
  private async teamOf(tenantId: string, user: SessionUser): Promise<string[] | null> {
    if (user.role === UserRole.ADMIN) return null;
    if (user.role !== UserRole.SALES_SUPERVISOR) return [user.userId];
    const team = await this.users.find({ where: { tenant_id: tenantId, supervisor_id: user.userId }, select: { id: true } });
    return [user.userId, ...team.map(({ id }) => id)];
  }

  private matching(dto: DirectoryFilterDto, user: SessionUser): Where<DirectoryRecord> {
    const where: Where<DirectoryRecord> = { kind: dto.kind };
    if (dto.domain_id) where.domain_id = dto.domain_id;
    if (dto.country) where.country = dto.country;
    if (dto.owner === 'unassigned') where.owner_id = null;
    else if (dto.owner) where.owner_id = dto.owner === 'me' ? user.userId : dto.owner;
    const text = dto.query?.trim();
    if (text) {
      const contains = Contains(text);
      where.or = [{ name: contains }, { whatsapp: contains }, { email: contains }, { detail: contains }];
      // Numbers are stored without the spaces that people type.
      const digits = text.replace(/[\s()+-]/g, '').replace(/^00/, '');
      if (/^\d{4,}$/.test(digits)) where.or.push({ whatsapp: Contains(digits) });
    }
    return where;
  }

  private async select(tenantId: string, dto: DirectorySelectionDto, user: SessionUser): Promise<DirectoryRecord[]> {
    const chosen: Where<DirectoryRecord> = dto.ids ? { kind: dto.kind, id: In(dto.ids) } : this.matching(dto, user);
    const records = await this.records.find({
      where: { and: [await this.visibleTo(tenantId, user), chosen] },
      select: { id: true, name: true, domain_id: true },
      order: NEWEST_FIRST,
      take: MAX_SELECTION + 1,
    });
    if (records.length > MAX_SELECTION)
      throw new BadRequestException(`الحد الأقصى ${MAX_SELECTION} سجل في العملية الواحدة؛ ضيّق نطاق التصفية`);
    if (records.length !== dto.expected_count)
      throw new ConflictException('تغيّرت القائمة ولم يتغير شيء من السجلات. راجع القائمة ثم حدد من جديد.');
    return records;
  }

  private record(
    tenantId: string, user: SessionUser, dto: DirectorySelectionDto, action: AuditLogAction, records: DirectoryRecord[],
    verb: string, details: object,
  ): void {
    const { title } = DIRECTORIES[dto.kind];
    for (const [domainId, list] of Map.groupBy(records, ({ domain_id }) => domain_id))
      void this.auditLog.log(tenantId, {
        user_id: user.userId, domain_id: domainId, module: 'directory', action, entity_type: 'directory_record', entity_name: title,
        description: `${verb} ${list.length} من سجلات ${title}`, new_values: { count: list.length, ...details },
      });
  }
}
