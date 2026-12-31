import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { acrossDomains, In, InjectRepository, Not, Repository, Where } from '../../database';
import { countryOfPhone, findCountry } from '../../common/utils/countries';
import { addToDomain } from '../customers/customer-domains';
import { Customer } from '../customers/entities/customer.entity';
import { DomainsService } from '../domains/domains.service';
import { Domain } from '../domains/entities/domain.entity';
import { Service } from '../domains/entities/service.entity';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import type { RecordContactDto } from './dto/lead-contact.dto';
import { LeadInterest } from './entities/lead-interest.entity';
import { ContactOutcome, LeadNote, LeadNoteType } from './entities/lead-note.entity';
import { LeadQueueItem, QueueStatus } from './entities/lead-queue-item.entity';
import { Lead, LeadStage } from './entities/lead.entity';

/** Nobody was talked to, so there is nothing to write. */
const outcomesWithoutText: readonly ContactOutcome[] = [ContactOutcome.NO_ANSWER, ContactOutcome.WRONG_NUMBER];
const inOrder = { created_at: 'ASC', position: 'ASC' } as const;

/** Shows employees the numbers given to them one batch at a time. */
@Injectable()
export class LeadQueueService {
  private readonly logger = new Logger(LeadQueueService.name);

  constructor(
    @InjectRepository(LeadQueueItem) private readonly items: Repository<LeadQueueItem>,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(LeadNote) private readonly notes: Repository<LeadNote>,
    @InjectRepository(LeadInterest) private readonly interests: Repository<LeadInterest>,
    @InjectRepository(Customer) private readonly customers: Repository<Customer>,
    @InjectRepository(Domain) private readonly domains: Repository<Domain>,
    @InjectRepository(Service) private readonly services: Repository<Service>,
    private readonly domainsService: DomainsService,
  ) {}

  /**
   * Opens the next batch of an employee once nothing of the current one waits for feedback.
   * Returns how many numbers appeared. Calling it again changes nothing.
   */
  async advance(tenantId: string, userId: string): Promise<number> {
    return acrossDomains(async () => {
      const own = { tenant_id: tenantId, user_id: userId };
      const domainIds = await this.usableDomains(tenantId, userId);
      if (!domainIds.length) return 0;
      // Of two calls at the same moment, one is run again by the database and then finds the batch open.
      return this.items.transaction(async () => {
        const open = await this.items.find({
          where: { ...own, status: QueueStatus.OPEN, domain_id: In(domainIds) },
          relations: { lead: true },
        });
        const gone = open.filter(({ lead }) => lead?.assigned_to !== userId);
        for (const item of gone) this.drop(item, item.lead ? 'أُسند إلى موظف آخر' : 'حُذف العميل المحتمل');
        await this.items.save(gone);
        if (gone.length < open.length) return 0;

        for (;;) {
          const waiting: Where<LeadQueueItem> = { ...own, status: QueueStatus.WAITING, domain_id: In(domainIds) };
          const first = await this.items.findOne({ where: waiting, relations: { distribution: true }, order: inOrder });
          if (!first) return 0;
          const { distribution, distribution_id } = first;
          const next = await this.items.find({
            where: { ...waiting, distribution_id }, order: inOrder, take: distribution.batch_size,
          });
          const opened = await this.open(next, userId, distribution.created_by);
          if (opened) return opened;
        }
      });
    });
  }

  /** The same, for use after a change that must not fail because of it. The next visit of the employee tries again. */
  async tryAdvance(tenantId: string, userId: string): Promise<void> {
    await this.advance(tenantId, userId).catch((error) =>
      this.logger.error('The next batch could not be opened', error instanceof Error ? error.stack : undefined));
  }

  /** The numbers of the current batch without feedback, with their leads, and how far the employee is. */
  async current(tenantId: string, userId: string) {
    await this.advance(tenantId, userId);
    const own = { tenant_id: tenantId, user_id: userId };
    const open = await this.items.find({
      where: { ...own, status: QueueStatus.OPEN },
      relations: {
        distribution: true,
        lead: { customer: true, assignedTo: true, interests: { service: true }, notes: { author: true } },
      },
      order: { ...inOrder, lead: { notes: { created_at: 'ASC' } } },
    });
    const domainIds = await acrossDomains(() => this.usableDomains(tenantId, userId));
    const [finished, waiting, all] = await Promise.all([
      open.length
        ? this.items.count({
            where: open
              .filter(({ distribution_id, batch }, index) =>
                index === open.findIndex((other) => other.distribution_id === distribution_id && other.batch === batch))
              .map(({ distribution_id, batch }) => ({ ...own, distribution_id, batch, status: QueueStatus.DONE })),
          })
        : 0,
      this.items.count({ where: { ...own, status: QueueStatus.WAITING } }),
      acrossDomains(() => this.items.count({ where: { ...own, status: QueueStatus.OPEN, domain_id: In(domainIds) } })),
    ]);
    return {
      name: open[0]?.distribution.name ?? null,
      batch: open[0]?.batch ?? null,
      done: finished,
      waiting,
      /** Open numbers in domains other than the one chosen at the top. */
      elsewhere: all - open.length,
      leads: open.flatMap(({ lead }) => lead ?? []),
    };
  }

  /** The number of this lead, if it waits for feedback. */
  openItem(tenantId: string, leadId: string): Promise<LeadQueueItem | null> {
    return this.items.findOne({ where: { tenant_id: tenantId, lead_id: leadId, status: QueueStatus.OPEN } });
  }

  /** Refuses feedback without words when somebody was talked to. */
  async assertComplete(tenantId: string, leadId: string, { outcome, note }: RecordContactDto): Promise<void> {
    if (note?.trim() || outcomesWithoutText.includes(outcome)) return;
    if (await this.openItem(tenantId, leadId)) throw new BadRequestException('اكتب ملاحظة بما قاله العميل، لأن الرقم ضمن دفعتك الحالية');
  }

  /** Employees do not get rid of a number of their batch by passing it on. */
  async assertMayLeave(tenantId: string, leadId: string, user: Partial<SessionUser> | string | undefined): Promise<void> {
    if (!user || typeof user === 'string' || user.role === UserRole.ADMIN) return;
    const item = await this.openItem(tenantId, leadId);
    if (item && item.user_id === user.id)
      throw new BadRequestException('سجّل نتيجة التواصل أولاً، لأن الرقم ضمن دفعتك الحالية');
  }

  /** Marks a number as answered. Run inside the transaction that stores the contact. Returns whose batch it is in. */
  async finish(tenantId: string, leadId: string, outcome: ContactOutcome, text: string): Promise<string | null> {
    const item = await this.openItem(tenantId, leadId);
    if (!item) return null;
    Object.assign(item, { status: QueueStatus.DONE, outcome, feedback: text || null, finished_at: new Date() });
    await this.items.save(item);
    return item.user_id;
  }

  private drop(item: LeadQueueItem, reason: string): void {
    Object.assign(item, { status: QueueStatus.DROPPED, feedback: reason, finished_at: new Date() });
  }

  /** Domains of the queue that accept new leads and that the employee still works in. */
  private async usableDomains(tenantId: string, userId: string): Promise<string[]> {
    const used = await this.items.aggregate<{ _id: string }>(
      { tenant_id: tenantId, user_id: userId, status: In([QueueStatus.OPEN, QueueStatus.WAITING]) },
      [{ $group: { _id: '$domain_id' } }],
    );
    if (!used.length) return [];
    const active = await this.domains.find({
      where: { tenant_id: tenantId, id: In(used.map(({ _id }) => _id)), is_active: true }, select: { id: true },
    });
    const usable: string[] = [];
    for (const { id } of active)
      if ((await this.domainsService.membersAmong(tenantId, id, [userId])).size) usable.push(id);
    return usable;
  }

  /** Creates the customers and leads of these numbers, which are all of one list. Returns how many there are. */
  private async open(batch: LeadQueueItem[], userId: string, authorId: string | null): Promise<number> {
    const { tenant_id, domain_id, distribution_id } = batch[0];
    const known = await this.customers.find({ where: { tenant_id, phone: In(batch.map(({ phone }) => phone)) } });
    const customers = new Map(known.map((customer) => [customer.phone, customer]));
    const running = await this.leads.find({
      where: {
        tenant_id, domain_id, customer_id: In(known.map(({ id }) => id)),
        stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
      },
      select: { customer_id: true },
    });
    const busy = new Set(running.map(({ customer_id }) => customer_id));
    const isBusy = ({ phone }: LeadQueueItem) => busy.has(customers.get(phone)?.id ?? '');
    const skipped = batch.filter(isBusy);
    for (const item of skipped) this.drop(item, 'لديه عميل محتمل مفتوح بالفعل');
    await this.items.save(skipped);
    const fresh = batch.filter((item) => !isBusy(item));
    if (!fresh.length) return 0;

    const added = fresh.filter(({ phone }) => !customers.has(phone)).map(({ phone, name, email, city, country, source }) =>
      this.customers.create({
        tenant_id, domain_ids: [domain_id], phone, name: name ?? phone, email, city, country,
        timezone: (findCountry(country) ?? countryOfPhone(phone))?.timezone ?? null, source,
      }));
    await this.customers.save(added);
    for (const customer of added) customers.set(customer.phone, customer);
    for (const { phone } of fresh) await addToDomain(this.customers, customers.get(phone)!, domain_id);

    const leads = fresh.map(({ phone, source }) =>
      this.leads.create({ tenant_id, domain_id, customer_id: customers.get(phone)!.id, assigned_to: userId, source }));
    await this.leads.save(leads);
    await this.notes.save(fresh.flatMap(({ notes }, index) =>
      notes
        ? this.notes.create({
            tenant_id, lead_id: leads[index].id, author_id: authorId, type: LeadNoteType.GENERAL, content: `ملاحظات الاستيراد: ${notes}`,
          })
        : []));
    // A service may have been stopped or deleted while the number was waiting.
    const offered = await this.services.find({
      where: { tenant_id, domain_id, id: In([...new Set(fresh.flatMap(({ service_ids }) => service_ids))]), is_active: true },
      select: { id: true },
    });
    const usable = new Set(offered.map(({ id }) => id));
    await this.interests.save(fresh.flatMap(({ service_ids }, index) =>
      service_ids.filter((id) => usable.has(id)).map((service_id) =>
        this.interests.create({ tenant_id, lead_id: leads[index].id, service_id, added_by: authorId }))));

    const last = await this.items.findOne({
      where: { tenant_id, user_id: userId, distribution_id, batch: Not(null) }, order: { batch: 'DESC' },
    });
    const opened_at = new Date();
    fresh.forEach((item, index) =>
      Object.assign(item, { status: QueueStatus.OPEN, lead_id: leads[index].id, batch: (last?.batch ?? 0) + 1, opened_at }));
    await this.items.save(fresh);
    return fresh.length;
  }
}
