import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { acrossDomains, In, InjectRepository, Not, Repository, Where } from '../../database';
import { countryOfPhone, findCountry, internationalPhone, phoneDigits } from '../../common/utils/countries';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { Customer } from '../customers/entities/customer.entity';
import { ParsedSheet, parseImportFile } from '../directory/import-file';
import { DomainsService } from '../domains/domains.service';
import type { Domain } from '../domains/entities/domain.entity';
import { NotificationCategory } from '../notifications/entities/notification.entity';
import { NotificationsService } from '../notifications/notifications.service';
import type { SessionUser } from '../session/session.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from '../users/entities/user.entity';
import {
  CreateDistributionDto, DistributionFileDto, DistributionItemsDto, DistributionListDto, TransferQueueDto,
} from './dto/lead-distribution.dto';
import { LeadDistribution } from './entities/lead-distribution.entity';
import type { ContactOutcome } from './entities/lead-note.entity';
import { LeadQueueItem, QueueStatus } from './entities/lead-queue-item.entity';
import { Lead, LeadStage } from './entities/lead.entity';
import { LeadQueueService } from './lead-queue.service';
import { servicesOfRow } from './leads-sheet';

export const LIST_MAX_ROWS = 5000;
const SHOWN_PROBLEMS = 200;
/** The fields of a row, with the longest text that fits. */
const FIELDS = { phone: 50, name: 255, email: 254, city: 100, country: 100, source: 100, notes: 2000, services: 2000 } as const;
type Field = keyof typeof FIELDS;

export interface ListFile {
  originalname: string;
  buffer: Buffer;
}
type Row = Pick<LeadQueueItem, 'phone' | 'name' | 'email' | 'city' | 'country' | 'source' | 'notes' | 'service_ids'>;
export interface Problem {
  row: number;
  text: string;
  reason: string;
}

/** Lists of numbers that administrators give to employees. */
@Injectable()
export class LeadDistributionsService {
  constructor(
    @InjectRepository(LeadDistribution) private readonly distributions: Repository<LeadDistribution>,
    @InjectRepository(LeadQueueItem) private readonly items: Repository<LeadQueueItem>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    private readonly queue: LeadQueueService,
    private readonly domains: DomainsService,
    private readonly notifications: NotificationsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** Without a mapping the headers of the file, otherwise what would be taken from it. Stores nothing. */
  async preview(tenantId: string, dto: DistributionFileDto, file: ListFile | undefined) {
    const domainId = await this.domains.forNewRecord(tenantId, dto.domain_id);
    const sheet = await this.read(file);
    if (!dto.mapping) return { headers: sheet.headers, samples: sheet.rows.slice(0, 5).map(({ cells }) => cells) };
    const { rows, problems } = await this.review(tenantId, domainId, sheet, dto.mapping);
    return {
      id: new Types.ObjectId().toHexString(),
      ready: rows.length,
      refused: problems.length,
      problems: problems.slice(0, SHOWN_PROBLEMS),
    };
  }

  /** Stores the list, gives its rows out in turn and opens the first batch of each employee. */
  async create(tenantId: string, dto: CreateDistributionDto, file: ListFile | undefined, user: SessionUser) {
    const stored = await this.countOf(tenantId, dto.id);
    if (stored) return stored;
    const domainId = await this.domains.forNewRecord(tenantId, dto.domain_id);
    for (const id of dto.user_ids) await this.assertRecipient(tenantId, domainId, id);
    const sheet = await this.read(file);
    const { rows, problems } = await this.review(tenantId, domainId, sheet, dto.mapping);
    if (!rows.length) throw new BadRequestException('لا يوجد في الملف رقم جديد يمكن توزيعه');
    const { id, name, batch_size, user_ids } = dto;
    try {
      const earlier = await this.distributions.transaction(async () => {
        // A repeated request may have been stored since the check above. If both run now, the unique ID stops one.
        const found = await this.countOf(tenantId, id);
        if (found) return found;
        await this.distributions.save(this.distributions.create({
          id, tenant_id: tenantId, domain_id: domainId, name, batch_size, created_by: user.id,
        }));
        await this.items.save(rows.map((row, position) => this.items.create({
          ...row, tenant_id: tenantId, domain_id: domainId, distribution_id: id, position,
          user_id: user_ids[position % user_ids.length],
        })));
        return null;
      });
      if (earlier) return earlier;
    } catch (error) {
      const other = (error as { code?: unknown }).code === 11000 ? await this.countOf(tenantId, id) : null;
      if (other) return other;
      throw error;
    }
    void this.auditLog.log(tenantId, {
      user_id: user.id, domain_id: domainId, module: 'leads', action: AuditLogAction.ASSIGN, entity_type: 'lead_distribution',
      entity_id: id, entity_name: name,
      description: `توزيع قائمة (${name}): ${rows.length} رقم على ${user_ids.length} موظف، ${batch_size} في الدفعة`,
      new_values: { numbers: rows.length, refused: problems.length, batch_size, user_ids },
    });
    for (const [index, userId] of user_ids.entries()) {
      const count = Math.floor(rows.length / user_ids.length) + (index < rows.length % user_ids.length ? 1 : 0);
      if (!count) continue;
      await this.queue.tryAdvance(tenantId, userId);
      await this.notify(tenantId, domainId, id, userId, 'وصلتك أرقام جديدة', `${count} رقم من قائمة «${name}»، تظهر لك على دفعات.`);
    }
    return { id, created: rows.length };
  }

  /** The lists, newest first, with what each employee has done. */
  async findAll(tenantId: string, { page, pageSize }: DistributionListDto) {
    const [data, total] = await this.distributions.findAndCount({
      where: { tenant_id: tenantId },
      relations: { createdBy: true },
      order: { created_at: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    const ids = data.map(({ id }) => id);
    type Group = { _id: { list: string; user: string | null; status: QueueStatus; outcome: ContactOutcome | null }; count: number };
    const groups = ids.length
      ? await this.items.aggregate<Group>({ tenant_id: tenantId, distribution_id: In(ids) }, [
          { $group: { _id: { list: '$distribution_id', user: '$user_id', status: '$status', outcome: '$outcome' }, count: { $sum: 1 } } },
        ])
      : [];
    const userIds = [...new Set(groups.flatMap(({ _id }) => _id.user ?? []))];
    const users = await this.users.find({ where: { tenant_id: tenantId, id: In(userIds) }, select: { id: true, name: true } });
    const names = new Map(users.map(({ id, name }) => [id, name]));
    return {
      data: data.map(({ id, name, domain_id, batch_size, created_at, createdBy }) => {
        const own = groups.filter(({ _id }) => _id.list === id);
        const outcomes: Partial<Record<ContactOutcome, number>> = {};
        const employees = new Map<string | null, Record<QueueStatus, number>>();
        for (const { _id: { user, status, outcome }, count } of own) {
          if (outcome) outcomes[outcome] = (outcomes[outcome] ?? 0) + count;
          const counts = employees.get(user) ?? { waiting: 0, open: 0, done: 0, dropped: 0 };
          counts[status] += count;
          employees.set(user, counts);
        }
        return {
          id, name, domain_id, batch_size, created_at, created_by_name: createdBy?.name ?? null, outcomes,
          employees: [...employees]
            .map(([user_id, counts]) => ({ user_id, name: user_id ? names.get(user_id) ?? null : null, ...counts }))
            .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '', 'ar')),
        };
      }),
      meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) || 1 },
    };
  }

  /** The numbers of a list with their feedback, in the order of the file. */
  async itemsOf(tenantId: string, id: string, { page, pageSize, user_id, status }: DistributionItemsDto) {
    await this.find(tenantId, id);
    const [data, total] = await this.items.findAndCount({
      where: { tenant_id: tenantId, distribution_id: id, ...(user_id ? { user_id } : {}), ...(status ? { status } : {}) },
      relations: { user: true },
      order: { position: 'ASC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return {
      data: data.map((item) => ({
        id: item.id, phone: item.phone, name: item.name, status: item.status, batch: item.batch, outcome: item.outcome,
        feedback: item.feedback, finished_at: item.finished_at, lead_id: item.lead_id, user_name: item.user?.name ?? null,
      })),
      meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) || 1 },
    };
  }

  /** Gives what an employee has not finished to another one, who sees the open numbers at once. */
  async transfer(tenantId: string, id: string, { from_user_id, to_user_id }: TransferQueueDto, user: SessionUser) {
    const list = await this.find(tenantId, id);
    if (from_user_id === to_user_id) throw new BadRequestException('اختر موظفاً آخر');
    const recipient = await this.assertRecipient(tenantId, list.domain_id, to_user_id);
    const moved = await this.items.transaction(async () => {
      const mine = { tenant_id: tenantId, distribution_id: id, user_id: from_user_id };
      const open = await this.items.find({ where: { ...mine, status: QueueStatus.OPEN } });
      // Leads that were already given to someone else stay there.
      await this.leads.update(
        { tenant_id: tenantId, id: In(open.flatMap(({ lead_id }) => lead_id ?? [])), assigned_to: from_user_id },
        { assigned_to: to_user_id },
      );
      const { affected } = await this.items.update(
        { ...mine, status: In([QueueStatus.OPEN, QueueStatus.WAITING]) }, { user_id: to_user_id },
      );
      return affected;
    });
    if (!moved) throw new BadRequestException('لا توجد أرقام متبقية لنقلها');
    void this.auditLog.log(tenantId, {
      user_id: user.id, domain_id: list.domain_id, module: 'leads', action: AuditLogAction.ASSIGN, entity_type: 'lead_distribution',
      entity_id: id, entity_name: list.name, description: `نقل ${moved} رقم من قائمة (${list.name}) إلى ${recipient.name}`,
      old_values: { user_id: from_user_id }, new_values: { user_id: to_user_id, numbers: moved },
    });
    await this.queue.tryAdvance(tenantId, to_user_id);
    await this.notify(tenantId, list.domain_id, id, to_user_id, 'وصلتك أرقام جديدة', `نُقل إليك ${moved} رقم من قائمة «${list.name}».`);
    return { moved };
  }

  /** Takes back the numbers that nobody has seen. Those of open batches stay with their employees. */
  async cancel(tenantId: string, id: string, user: SessionUser) {
    const list = await this.find(tenantId, id);
    const { affected } = await this.items.delete({ tenant_id: tenantId, distribution_id: id, status: QueueStatus.WAITING });
    if (!affected) throw new BadRequestException('لا توجد أرقام منتظرة في هذه القائمة');
    void this.auditLog.log(tenantId, {
      user_id: user.id, domain_id: list.domain_id, module: 'leads', action: AuditLogAction.DELETE, entity_type: 'lead_distribution',
      entity_id: id, entity_name: list.name, description: `إلغاء ${affected} رقم لم يظهر بعد من قائمة (${list.name})`,
      new_values: { numbers: affected },
    });
    return { cancelled: affected };
  }

  private async countOf(tenantId: string, id: string): Promise<{ id: string; created: number } | null> {
    if (!(await this.distributions.count({ where: { tenant_id: tenantId, id } }))) return null;
    return { id, created: await this.items.count({ where: { tenant_id: tenantId, distribution_id: id } }) };
  }

  private async find(tenantId: string, id: string): Promise<LeadDistribution> {
    const list = await this.distributions.findOne({ where: { id, tenant_id: tenantId } });
    if (!list) throw new NotFoundException('القائمة غير موجودة');
    return list;
  }

  private async assertRecipient(tenantId: string, domainId: string, userId: string): Promise<User> {
    const user = await this.users.findOne({
      where: { id: userId, tenant_id: tenantId, is_active: true, role: Not(UserRole.TECH_SUPPORT) },
    });
    if (!user) throw new BadRequestException('أحد الموظفين المحددين غير متاح لاستلام الأرقام');
    await this.domains.assertMember(tenantId, domainId, userId);
    return user;
  }

  private async notify(tenantId: string, domain_id: string, id: string, user_id: string, title: string, description: string) {
    // The list is stored by now; a notification that fails must not make it look as if it was not.
    await this.notifications.create(tenantId, {
      user_id, title, description, domain_id, category: NotificationCategory.TASKS, is_important: true,
      reference_type: 'lead_batch', reference_id: id,
    }).catch(() => {});
  }

  private read(file: ListFile | undefined): Promise<ParsedSheet> {
    if (!file?.buffer) throw new BadRequestException('يرجى إرفاق ملف Excel أو CSV');
    return parseImportFile(file.originalname, file.buffer, { maxRows: LIST_MAX_ROWS, firstSheetOnly: true });
  }

  /** The rows that can be given out, and why the others cannot. */
  private async review(
    tenantId: string, domainId: string, sheet: ParsedSheet, mapping: Record<string, number>,
  ): Promise<{ rows: Row[]; problems: Problem[] }> {
    if (Object.entries(mapping).some(([field, column]) => !Object.hasOwn(FIELDS, field) || !Number.isInteger(column) || !sheet.headers[column]))
      throw new BadRequestException('أعمدة الملف لا تطابق الاختيار');
    if (mapping.phone === undefined) throw new BadRequestException('اختر عمود رقم الهاتف');
    const home = (await this.tenants.findOne({ where: { id: tenantId } }))?.country;
    const domain = (await this.domains.findAll(tenantId)).find(({ id }) => id === domainId)!;
    if (phoneOf(sheet.headers[mapping.phone], home))
      throw new BadRequestException('الصف الأول في الملف رقم وليس عنواناً. أضف صفاً أعلاه بعناوين الأعمدة');

    const problems: Problem[] = [];
    const read: { row: number; values: Row }[] = [];
    const rowOf = new Map<string, number>();
    for (const { rowNumber, cells } of sheet.rows) {
      const text = (cells[mapping.phone] ?? '').trim();
      try {
        const values = readRow(cells, mapping, domain, home);
        const earlier = rowOf.get(values.phone);
        if (earlier) throw new Error(`مكرر داخل الملف مع الصف ${earlier}`);
        rowOf.set(values.phone, rowNumber);
        read.push({ row: rowNumber, values });
      } catch (error) {
        problems.push({ row: rowNumber, text, reason: (error as Error).message });
      }
    }
    const taken = await this.taken(tenantId, domainId, [...rowOf.keys()]);
    const rows: Row[] = [];
    for (const { row, values } of read) {
      const reason = taken.get(values.phone);
      if (reason) problems.push({ row, text: values.phone, reason });
      else rows.push(values);
    }
    return { rows, problems: problems.sort((a, b) => a.row - b.row) };
  }

  /** Numbers that somebody already works on or waits for in this domain. */
  private async taken(tenantId: string, domain_id: string, phones: string[]): Promise<Map<string, string>> {
    const own = { tenant_id: tenantId, domain_id };
    const taken = new Map<string, string>();
    const customers = await acrossDomains(() =>
      this.customers.find({ where: { tenant_id: tenantId, phone: In(phones) }, select: { id: true, phone: true } }));
    const leads: Where<Lead> = {
      ...own, customer_id: In(customers.map(({ id }) => id)), stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
    };
    const busy = new Set((await this.leads.find({ where: leads, select: { customer_id: true } })).map(({ customer_id }) => customer_id));
    for (const { id, phone } of customers) if (busy.has(id)) taken.set(phone, 'لديه عميل محتمل مفتوح بالفعل');
    const waiting = await this.items.find({
      where: { ...own, phone: In(phones), status: QueueStatus.WAITING }, select: { phone: true },
    });
    for (const { phone } of waiting) taken.set(phone, 'منتظر في قائمة أخرى');
    return taken;
  }
}

/** The number with its country code, or null when it cannot be one. */
function phoneOf(text: string, home: string | null | undefined): string | null {
  // Several numbers in one cell would otherwise run together.
  if (!/^[+\d\u0660-\u0669\u06f0-\u06f9\s().\-\u200e\u200f\u202a-\u202e]+$/.test(text)) return null;
  const phone = internationalPhone(text.replace(/[\u200e\u200f\u202a-\u202e]/g, ''), home);
  const { length } = phoneDigits(phone);
  return length >= 8 && length <= 15 ? phone : null;
}

function readRow(cells: string[], mapping: Record<string, number>, domain: Domain, home: string | null | undefined): Row {
  const read = (field: Field) => (mapping[field] === undefined ? '' : (cells[mapping[field]] ?? '').trim().slice(0, FIELDS[field]));
  const text = read('phone');
  if (!text) throw new Error('رقم الهاتف غير موجود');
  const phone = phoneOf(text, home);
  if (!phone) throw new Error('رقم الهاتف غير صالح');
  return {
    phone,
    name: read('name') || null,
    email: read('email') || null,
    city: read('city') || null,
    country: (findCountry(read('country')) ?? countryOfPhone(phone))?.code ?? null,
    source: read('source') || 'استيراد إكسيل',
    notes: read('notes') || null,
    service_ids: servicesOfRow(domain, read('services')).map(({ id }) => id),
  };
}
