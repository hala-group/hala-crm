import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { In, InjectRepository, Not, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { CustomersService } from '../customers/customers.service';
import { Conversation } from '../inbox/entities/conversation.entity';
import { InboxGateway } from '../inbox/inbox.gateway';
import type { SessionUser } from '../session/session.service';
import { outcomeLabels, outcomesWithoutService, stageAfter } from './contact-outcome';
import { LeadFromConversationDto, RecordContactDto } from './dto/lead-contact.dto';
import { ContactOutcome, LeadNote, LeadNoteType } from './entities/lead-note.entity';
import { Lead, LeadStage } from './entities/lead.entity';
import { LeadInterestsService } from './lead-interests.service';
import { LeadQueueService } from './lead-queue.service';
import { LeadsService } from './leads.service';

/** What came out of talking to a lead, and leads that start from a WhatsApp conversation. */
@Injectable()
export class LeadContactsService {
  constructor(
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(LeadNote) private readonly notes: Repository<LeadNote>,
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    private readonly leadsService: LeadsService,
    private readonly interests: LeadInterestsService,
    private readonly customers: CustomersService,
    private readonly auditLog: AuditLogService,
    private readonly gateway: InboxGateway,
    private readonly queue: LeadQueueService,
  ) {}

  /** Stores the contact, the services, the stage and the next follow-up together, or nothing of them. */
  async record(tenantId: string, leadId: string, dto: RecordContactDto, user: SessionUser): Promise<Lead> {
    const current = await this.leadsService.findOne(tenantId, leadId, user);
    const { domain_id, stage: oldStage } = current;
    const followUpAt = this.followUp(dto.follow_up_at);
    if (dto.outcome === ContactOutcome.CALL_LATER && !followUpAt)
      throw new BadRequestException('حدد موعد المتابعة، لأن العميل طلب التواصل لاحقاً');
    if (stageAfter(oldStage, dto.outcome) === LeadStage.CLOSED && followUpAt)
      throw new BadRequestException('لا يمكن تحديد موعد متابعة لعميل محتمل مغلق');
    await this.queue.assertComplete(tenantId, leadId, dto);
    const services = dto.service_ids && (await this.interests.choose(tenantId, domain_id, dto.service_ids, leadId));

    if (!outcomesWithoutService.includes(dto.outcome)) {
      const wanted = services ?? (await this.interests.wantedBy(current));
      if (!wanted.length && (await this.interests.areOffered(tenantId, domain_id)))
        throw new BadRequestException('اختر خدمة واحدة على الأقل');
    }

    const label = outcomeLabels[dto.outcome];
    const text = dto.note?.trim() ?? '';
    const change = await this.leads.transaction(async () => {
      const lead = await this.leads.findOne({ where: { id: leadId, tenant_id: tenantId } });
      if (!lead) throw new NotFoundException('العميل المحتمل غير موجود');
      const before = lead.stage;
      lead.stage = stageAfter(before, dto.outcome);
      const isClosed = lead.stage === LeadStage.CLOSED;
      if (isClosed && before !== LeadStage.CLOSED) lead.close_reason = (text || label).slice(0, 500);
      else if (!isClosed) lead.close_reason = null;

      const nextFollowUp = isClosed ? null : followUpAt;
      if (nextFollowUp !== undefined) {
        lead.follow_up_at = nextFollowUp;
        lead.reminder_sent_at = null;
        lead.reminder_note = nextFollowUp ? text.slice(0, 500) || null : null;
      }
      await this.leads.save(lead);

      // The history names what was refused; after any other contact, it names what is wanted.
      const isRefusal = isClosed && dto.outcome === ContactOutcome.NOT_INTERESTED;
      const refused = isRefusal ? await this.interests.namesOf(lead) : [];
      if (isRefusal) await this.interests.set(lead, [], user.id);
      else if (services) await this.interests.set(lead, services, user.id);
      const service_names = isRefusal ? refused : await this.interests.namesOf(lead);

      await this.notes.save(this.notes.create({
        tenant_id: tenantId, lead_id: leadId, author_id: user.id,
        type: dto.method, outcome: dto.outcome, content: text || label, service_names,
      }));
      const queueOwner = await this.queue.finish(tenantId, leadId, dto.outcome, text);
      return { before, after: lead.stage, service_names, queueOwner };
    });
    if (change.queueOwner) await this.queue.tryAdvance(tenantId, change.queueOwner);

    const lead = await this.leadsService.findOne(tenantId, leadId, user);
    void this.auditLog.log(tenantId, {
      user_id: user.id, module: 'leads', entity_type: 'lead', entity_id: lead.id, domain_id: lead.domain_id,
      action: change.before === change.after ? AuditLogAction.UPDATE : AuditLogAction.STAGE_CHANGE,
      entity_name: lead.customer?.name || lead.id,
      description: `تسجيل نتيجة تواصل مع العميل المحتمل (${lead.customer?.name || lead.id}): ${label}`,
      old_values: { stage: change.before },
      new_values: { stage: change.after, outcome: dto.outcome, services: change.service_names, follow_up_at: lead.follow_up_at },
    });
    return lead;
  }

  async removeService(tenantId: string, leadId: string, serviceId: string, user: SessionUser): Promise<Lead> {
    const lead = await this.leadsService.findOne(tenantId, leadId, user);
    const name = await this.interests.remove(lead, serviceId);
    void this.auditLog.log(tenantId, {
      user_id: user.id, module: 'leads', action: AuditLogAction.UPDATE, entity_type: 'lead', entity_id: lead.id,
      domain_id: lead.domain_id, entity_name: lead.customer?.name || lead.id,
      description: `إزالة الخدمة (${name}) من العميل المحتمل (${lead.customer?.name || lead.id})`,
    });
    return this.leadsService.findOne(tenantId, leadId, user);
  }

  /** The domain and the customer are those of the conversation. An open lead of the customer is used again. */
  async fromConversation(
    tenantId: string, dto: LeadFromConversationDto, user: SessionUser,
  ): Promise<{ lead: Lead; isNew: boolean }> {
    const conversation = await this.conversations.findOne({ where: { id: dto.conversation_id, tenant_id: tenantId } });
    if (!conversation) throw new NotFoundException('المحادثة غير موجودة');
    const { customer_id, domain_id } = conversation;
    if (!customer_id) throw new BadRequestException('المحادثة غير مرتبطة بعميل؛ أضفه من صفحة العملاء المحتملين');

    const open = await this.leads.findOne({
      where: { tenant_id: tenantId, domain_id, customer_id, stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])) },
      order: { created_at: 'DESC' },
    });
    const lead = open ? await this.addTo(await this.ownLead(tenantId, open, user), dto, user) : await this.start(tenantId, conversation, dto, user);

    if (conversation.lead_id !== lead.id) {
      conversation.lead_id = lead.id;
      await this.conversations.save(conversation);
      this.gateway.emitConversationUpdated(conversation);
    }
    return { lead, isNew: !open };
  }

  private async start(
    tenantId: string, { customer_id, domain_id }: Conversation, dto: LeadFromConversationDto, user: SessionUser,
  ): Promise<Lead> {
    const follow_up_at = this.followUp(dto.follow_up_at)?.toISOString();
    const lead = await this.leadsService.create(tenantId, {
      domain_id, customer_id, assigned_to: user.id, source: 'whatsapp',
      stage: dto.service_ids?.length ? LeadStage.INTERESTED : LeadStage.NEW,
      service_ids: dto.service_ids, notes: dto.note, follow_up_at,
    }, user);
    const name = dto.name?.trim();
    if (!name || name === lead.customer.name) return lead;
    await this.customers.update(tenantId, customer_id, { name });
    return this.leadsService.findOne(tenantId, lead.id, user);
  }

  /** What was entered for a new lead is added to the open one instead. */
  private async addTo({ id, tenant_id, domain_id }: Lead, dto: LeadFromConversationDto, user: SessionUser): Promise<Lead> {
    const services = await this.interests.choose(tenant_id, domain_id, dto.service_ids ?? [], id);
    const followUpAt = this.followUp(dto.follow_up_at);
    const content = dto.note?.trim();
    if (!services.length && !followUpAt && !content) return this.leadsService.findOne(tenant_id, id, user);
    await this.leads.transaction(async () => {
      const lead = await this.leads.findOne({ where: { id, tenant_id } });
      if (!lead) throw new NotFoundException('العميل المحتمل غير موجود');
      if (services.length) {
        if (lead.stage === LeadStage.NEW) lead.stage = LeadStage.INTERESTED;
        await this.interests.set(lead, [...(await this.interests.wantedBy(lead)), ...services], user.id);
      }
      if (followUpAt) {
        lead.follow_up_at = followUpAt;
        lead.reminder_sent_at = null;
      }
      await this.leads.save(lead);
      if (content)
        await this.notes.save(this.notes.create({
          tenant_id, lead_id: id, author_id: user.id, type: LeadNoteType.GENERAL, content,
        }));
    });
    const lead = await this.leadsService.findOne(tenant_id, id, user);
    void this.auditLog.log(tenant_id, {
      user_id: user.id, module: 'leads', action: AuditLogAction.UPDATE, entity_type: 'lead', entity_id: id, domain_id,
      entity_name: lead.customer?.name || id,
      description: `إضافة بيانات من محادثة واتساب إلى العميل المحتمل (${lead.customer?.name || id})`,
      new_values: { services: services.map(({ name }) => name), follow_up_at: lead.follow_up_at },
    });
    return lead;
  }

  private async ownLead(tenantId: string, open: Lead, user: SessionUser): Promise<Lead> {
    try {
      return await this.leadsService.findOne(tenantId, open.id, user);
    } catch (error) {
      if (!(error instanceof ForbiddenException)) throw error;
      throw new ConflictException(
        open.assignedTo
          ? `لهذا العميل عميل محتمل مفتوح مع ${open.assignedTo.name}`
          : 'لهذا العميل عميل محتمل مفتوح لم يُسند إلى موظف؛ اطلب من مدير النظام إسناده إليك',
      );
    }
  }

  /** `undefined` leaves the date as it is, `null` clears it. */
  private followUp(value: string | null | undefined): Date | null | undefined {
    if (value === undefined || value === null) return value;
    const date = new Date(value);
    if (date.getTime() < Date.now() - 60_000) throw new BadRequestException('موعد المتابعة يجب أن يكون في المستقبل');
    return date;
  }
}
