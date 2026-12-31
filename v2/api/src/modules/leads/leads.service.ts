import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import {
  acrossDomains,
  Contains,
  In,
  InjectRepository,
  LessThanOrEqual,
  Not,
  Repository,
  runAsSystem,
  Where,
} from '../../database';
import { Lead, LeadStage, LeadPriority } from './entities/lead.entity';
import { LeadNote, LeadNoteType } from './entities/lead-note.entity';
import { LeadInterestsService } from './lead-interests.service';
import { LeadQueueService } from './lead-queue.service';
import { Notification, NotificationCategory, NotificationStatus } from '../notifications/entities/notification.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { Customer } from '../customers/entities/customer.entity';
import { addToDomain } from '../customers/customer-domains';
import { CustomersService } from '../customers/customers.service';
import { UpdateCustomerDto } from '../customers/dto/update-customer.dto';
import { countryOfPhone, findCountry } from '../../common/utils/countries';
import { DomainsService } from '../domains/domains.service';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { ChangeLeadStageDto } from './dto/change-stage.dto';
import { CreateLeadNoteDto } from './dto/create-lead-note.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import { LeadSearchDto } from './dto/lead-search.dto';
import { PaginatedResult } from '../../common/dto/pagination.dto';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { GeoService } from '../geo/geo.service';
import { InboxGateway } from '../inbox/inbox.gateway';
import { cellText, domainOfRow, servicesOfRow } from './leads-sheet';
import * as ExcelJS from 'exceljs';

@Injectable()
export class LeadsService implements OnModuleInit, OnModuleDestroy {
  private reminderInterval: any;
  private readonly listRelations = {
    customer: true,
    assignedTo: true,
    closedByUser: true,
    interests: { service: true },
    notes: { author: true },
  };

  constructor(
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(LeadNote)
    private readonly noteRepository: Repository<LeadNote>,
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    private readonly customersService: CustomersService,
    private readonly auditLogService: AuditLogService,
    private readonly geoService: GeoService,
    private readonly domainsService: DomainsService,
    private readonly interests: LeadInterestsService,
    private readonly queue: LeadQueueService,
    @Optional()
    @Inject(forwardRef(() => InboxGateway))
    private readonly inboxGateway?: InboxGateway,
  ) {}

  onModuleInit() {
    // تشغيل فحص تذكيرات المتابعة كل 60 ثانية لجميع المستأجرين
    this.reminderInterval = setInterval(() => {
      this.checkAndSyncLeadReminders().catch(() => {});
    }, 60 * 1000);
  }

  onModuleDestroy() {
    if (this.reminderInterval) {
      clearInterval(this.reminderInterval);
    }
  }

  private isSalesRep(user: any): boolean {
    if (!user) return false;
    const role = typeof user === 'string' ? '' : user.role?.toLowerCase();
    return role === 'sales_rep';
  }

  private isSalesSupervisor(user: any): boolean {
    if (!user) return false;
    const role = typeof user === 'string' ? '' : user.role?.toLowerCase();
    return role === 'sales_supervisor';
  }

  private async getSupervisedTeamUserIds(tenantId: string, supervisorId: string): Promise<string[]> {
    const team = await this.userRepository.find({
      where: { tenant_id: tenantId, supervisor_id: supervisorId },
      select: { id: true },
    });
    return [supervisorId, ...team.map((m) => m.id)];
  }

  private getUserId(user: any): string | undefined {
    if (!user) return undefined;
    if (typeof user === 'string') return user;
    return user.userId || user.id;
  }

  /**
   * إنشاء عميل محتمل (Lead) وربطه بعميل موجود أو التحقق من نطاق المستأجر
   */
  async create(
    tenantId: string,
    createDto: CreateLeadDto,
    user?: any,
  ): Promise<Lead> {
    const domainId = await this.domainsService.forNewRecord(tenantId, createDto.domain_id);
    const services = await this.interests.choose(tenantId, domainId, createDto.service_ids ?? []);
    let customerId = createDto.customer_id;

    if (!customerId) {
      if (createDto.customer && createDto.customer.name && createDto.customer.phone) {
        const rawPhone = createDto.customer.phone.trim();
        const formattedPhone = await this.geoService.phone(tenantId, rawPhone);

        // البحث أولاً عما إذا كان العميل مسجلاً مسبقاً بنفس رقم الهاتف ضمن نفس المستأجر
        const existingCustomer = await acrossDomains(() =>
          this.customerRepository.findOne({
            where: {
              tenant_id: tenantId,
              or: [{ phone: In([rawPhone, formattedPhone]) }, { phone: Contains(formattedPhone.slice(-10)) }],
            },
          }),
        );

        if (existingCustomer) {
          await addToDomain(this.customerRepository, existingCustomer, domainId);
          customerId = existingCustomer.id;
        } else {
          const newCust = await this.customersService.create(tenantId, {
            name: createDto.customer.name.trim(),
            phone: formattedPhone,
            city: createDto.customer.city || undefined,
            country: createDto.customer.country || undefined,
            address: createDto.customer.address || undefined,
            email: createDto.customer.email || undefined,
          }, [domainId]);
          customerId = newCust.id;
        }
      } else {
        throw new BadRequestException('معرف العميل (customer_id) أو بيانات العميل (customer) مطلوبة لإنشاء العميل المحتمل');
      }
    } else {
      // التأكد من أن العميل يتبع نفس المستأجر
      const customer = await this.customersService.findOne(tenantId, customerId);
      await addToDomain(this.customerRepository, customer, domainId);
    }

    const authorId = this.getUserId(user);
    let assignedTo = createDto.assigned_to || null;
    if (this.isSalesRep(user) && !assignedTo && authorId) {
      assignedTo = authorId;
    } else if (this.isSalesSupervisor(user) && authorId) {
      const teamUserIds = await this.getSupervisedTeamUserIds(tenantId, authorId);
      if (assignedTo && !teamUserIds.includes(assignedTo)) {
        throw new ForbiddenException('لا يمكنك إسناد العميل المحتمل إلا لأحد موظفي فريقك فقط');
      }
      if (!assignedTo) {
        assignedTo = authorId;
      }
    }

    await this.domainsService.assertMember(tenantId, domainId, assignedTo);

    const values: Partial<Lead> = {
      tenant_id: tenantId,
      domain_id: domainId,
      customer_id: customerId,
      assigned_to: assignedTo,
      stage: createDto.stage || LeadStage.NEW,
      priority: createDto.priority,
      source: createDto.source || null,
      estimated_value: createDto.estimated_value || null,
      follow_up_at: createDto.follow_up_at ? new Date(createDto.follow_up_at) : null,
      reminder_sent_at: null,
      reminder_note: createDto.reminder_note || null,
    };

    // معالجة الملاحظة الأولية سواء كانت نصاً مباشراً أو مصفوفة كائنات
    let noteText = '';
    if (typeof createDto.notes === 'string') {
      noteText = createDto.notes.trim();
    } else if (Array.isArray(createDto.notes) && createDto.notes.length > 0) {
      const first = createDto.notes[0];
      noteText = (typeof first === 'string' ? first : first?.content || '').trim();
    }

    const savedLead = await this.leadRepository.transaction(async () => {
      const lead = await this.leadRepository.save(this.leadRepository.create(values));
      if (services.length) await this.interests.set(lead, services, authorId);
      if (noteText) {
        await this.noteRepository.save(
          this.noteRepository.create({
            tenant_id: tenantId,
            lead_id: lead.id,
            author_id: authorId || null,
            type: LeadNoteType.GENERAL,
            content: noteText,
          }),
        );
      }
      return lead;
    });

    const createdLead = await this.findOne(tenantId, savedLead.id, user);

    void this.auditLogService.log(
      tenantId,
      {
        user_id: authorId,
        action: AuditLogAction.CREATE,
        entity_type: 'lead',
        domain_id: createdLead.domain_id,
        entity_id: createdLead.id,
        entity_name: createdLead.customer?.name || createdLead.id,
        module: 'leads',
        description: `تم إنشاء عميل محتمل جديد للعميل: ${createdLead.customer?.name || createdLead.id}`,
        new_values: {
          customer_name: createdLead.customer?.name,
          customer_phone: createdLead.customer?.phone,
          stage: createdLead.stage,
          priority: createdLead.priority,
          assigned_to: createdLead.assigned_to,
        },
      },
    );

    return createdLead;
  }

  /**
   * استرجاع قائمة الصفقات مع دعم الفلترة (المرحلة، الموظف، الأولوية) وترقيم الصفحات
   * مع حصر رؤية موظف المبيعات على عملائه فقط + العملاء غير المعينين
   */
  async findAll(
    tenantId: string,
    query: LeadQueryDto,
    user?: any,
  ): Promise<PaginatedResult<Lead>> {
    this.checkAndSyncLeadReminders(tenantId).catch(() => {});

    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const skip = (page - 1) * pageSize;

    const allowedSortFields = ['created_at', 'updated_at', 'estimated_value', 'stage', 'priority'];
    const sortBy = allowedSortFields.includes(query.sortBy)
      ? query.sortBy
      : 'created_at';
    const sortOrder = query.sortOrder || 'DESC';

    const where: Where<Lead> = { tenant_id: tenantId };

    // عزل الصلاحيات: موظف المبيعات يرى فقط عملائه، ومشرف المبيعات يرى فقط فريقه
    const currentUserId = this.getUserId(user);
    if (this.isSalesRep(user) && currentUserId) {
      where.assigned_to = currentUserId;
    } else if (this.isSalesSupervisor(user) && currentUserId) {
      const teamUserIds = await this.getSupervisedTeamUserIds(tenantId, currentUserId);
      where.assigned_to = In(
        query.assigned_to ? teamUserIds.filter((userId) => userId === query.assigned_to) : teamUserIds,
      );
    } else if (query.assigned_to) {
      where.assigned_to = query.assigned_to === 'unassigned' ? null : query.assigned_to;
    }

    if (query.stage) where.stage = query.stage;
    if (query.priority) where.priority = query.priority;
    if (query.source) where.source = query.source;
    if (query.due) {
      where.follow_up_at = LessThanOrEqual(new Date());
      where.stage ??= Not(In([LeadStage.CONVERTED, LeadStage.CLOSED]));
    }

    const [data, total] = await this.leadRepository.findAndCount({
      where,
      relations: this.listRelations,
      order: { [sortBy]: sortOrder, notes: { created_at: 'ASC' } },
      skip,
      take: pageSize,
    });

    return {
      data,
      meta: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    };
  }

  /**
   * بحث آمن في الصفقات والعملاء المرتبطين عبر POST body مع تطبيق العزل
   */
  async search(
    tenantId: string,
    searchDto: LeadSearchDto,
    user?: any,
  ): Promise<Lead[]> {
    this.checkAndSyncLeadReminders(tenantId).catch(() => {});

    const limit = searchDto.limit || 20;
    const matches = Contains(searchDto.query.trim());
    const customers = await this.customerRepository.find({
      where: {
        tenant_id: tenantId,
        or: [{ name: matches }, { phone: matches }, { email: matches }, { city: matches }],
      },
      select: { id: true },
    });

    const where: Where<Lead> = {
      tenant_id: tenantId,
      or: [{ customer_id: In(customers.map((customer) => customer.id)) }, { source: matches }],
    };

    const currentUserId = this.getUserId(user);
    if (this.isSalesRep(user) && currentUserId) {
      where.assigned_to = currentUserId;
    } else if (this.isSalesSupervisor(user) && currentUserId) {
      where.assigned_to = In(await this.getSupervisedTeamUserIds(tenantId, currentUserId));
    }

    return this.leadRepository.find({
      where,
      relations: this.listRelations,
      order: { created_at: 'DESC', notes: { created_at: 'ASC' } },
      take: limit,
    });
  }

  /**
   * استرجاع تفاصيل صفقة مع كافة الملاحظات (Timeline) وحظر الوصول لغير المصرح لهم
   */
  async findOne(tenantId: string, id: string, user?: any): Promise<Lead> {

    const lead = await this.leadRepository.findOne({
      where: { id, tenant_id: tenantId },
      relations: this.listRelations,
      order: {
        notes: {
          created_at: 'ASC',
        },
      },
    });

    if (!lead) {
      throw new NotFoundException(`العميل المحتمل ذو المعرف "${id}" غير موجود`);
    }

    const currentUserId = this.getUserId(user);
    if (this.isSalesRep(user) && currentUserId) {
      if (lead.assigned_to !== currentUserId) {
        throw new ForbiddenException(
          'غير مصرح لك بالاطلاع على هذا العميل المحتمل لأنه مخصص لموظف آخر',
        );
      }
    } else if (this.isSalesSupervisor(user) && currentUserId) {
      const teamUserIds = await this.getSupervisedTeamUserIds(tenantId, currentUserId);
      if (!lead.assigned_to || !teamUserIds.includes(lead.assigned_to)) {
        throw new ForbiddenException(
          'غير مصرح لك بالاطلاع على هذا العميل المحتمل لأنه يتبع لفريق مشرف آخر',
        );
      }
    }

    if (lead?.notes) {
      lead.notes = lead.notes.filter(
        (n) => n.type !== LeadNoteType.STATUS_CHANGE && !n.content.startsWith('تم تغيير المرحلة'),
      );
    }

    return lead;
  }

  /**
   * تحديث بيانات عميل محتمل مع قيود إعادة التعيين لموظفي المبيعات
   */
  async update(
    tenantId: string,
    id: string,
    updateDto: UpdateLeadDto,
    user?: any,
  ): Promise<Lead> {
    const lead = await this.findOne(tenantId, id, user);
    const currentUserId = this.getUserId(user);

    const oldSnapshot: Record<string, any> = {
      domain_id: lead.domain_id,
      customer_id: lead.customer_id,
      assigned_to: lead.assigned_to,
      stage: lead.stage,
      priority: lead.priority,
      source: lead.source,
      close_reason: lead.close_reason,
    };

    if (updateDto.domain_id && updateDto.domain_id !== lead.domain_id) {
      await this.assertCanMove(lead);
      lead.domain_id = await this.domainsService.forNewRecord(tenantId, updateDto.domain_id);
      await this.domainsService.assertMember(tenantId, lead.domain_id, updateDto.assigned_to ?? lead.assigned_to);
      await addToDomain(this.customerRepository, lead.customer, lead.domain_id);
    }

    if (updateDto.customer_id && updateDto.customer_id !== lead.customer_id) {
      const customer = await this.customersService.findOne(tenantId, updateDto.customer_id);
      await addToDomain(this.customerRepository, customer, lead.domain_id);
      lead.customer_id = updateDto.customer_id;
    }

    // Update associated customer details if provided
    if (lead.customer_id && (updateDto.name || updateDto.phone || updateDto.city || updateDto.country)) {
      const custUpdate: UpdateCustomerDto = {};
      if (updateDto.name) custUpdate.name = updateDto.name.trim();
      if (updateDto.phone) custUpdate.phone = await this.geoService.phone(tenantId, updateDto.phone);
      if (updateDto.city) custUpdate.city = updateDto.city;
      if (updateDto.country) custUpdate.country = updateDto.country;
      await this.customersService.update(tenantId, lead.customer_id, custUpdate);
    }

    // التعامل مع تعيين وتحويل الموظف المسؤول (التحويل متاح للموظفين والمديرين والمشرفين)
    const oldAssignedTo = lead.assigned_to;
    let targetAssigneeId: string | null | undefined = undefined;

    if (updateDto.assigned_to !== undefined) {
      targetAssigneeId = updateDto.assigned_to || null;
    } else if (updateDto.rep_name !== undefined) {
      if (updateDto.rep_name === 'غير محدد' || updateDto.rep_name === 'unassigned' || !updateDto.rep_name.trim()) {
        targetAssigneeId = null;
      } else {
        const targetUser = await this.userRepository.findOne({
          where: { name: updateDto.rep_name.trim(), tenant_id: tenantId },
        });
        if (targetUser) {
          targetAssigneeId = targetUser.id;
        }
      }
    }

    if (targetAssigneeId !== undefined && targetAssigneeId !== oldAssignedTo) {
      await this.queue.assertMayLeave(tenantId, id, user);
      // إذا كان المستخدم مشرفاً، نتحقق أن المستلم من ضمن فريقه (إن لم يكن المدير)
      if (this.isSalesSupervisor(user) && currentUserId && targetAssigneeId) {
        const teamUserIds = await this.getSupervisedTeamUserIds(tenantId, currentUserId);
        if (!teamUserIds.includes(targetAssigneeId)) {
          throw new ForbiddenException('لا يمكنك إسناد العميل المحتمل إلا لأحد موظفي فريقك فقط');
        }
      }

      await this.domainsService.assertMember(tenantId, lead.domain_id, targetAssigneeId);

      lead.assigned_to = targetAssigneeId;

      // تسجيل عملية التحويل في الملاحظات وتنبيه الزميل المستلم
      if (oldAssignedTo && targetAssigneeId) {
        const [oldUser, newUser] = await Promise.all([
          this.userRepository.findOne({ where: { id: oldAssignedTo, tenant_id: tenantId } }),
          this.userRepository.findOne({ where: { id: targetAssigneeId, tenant_id: tenantId } }),
        ]);

        const senderName = (typeof user === 'object' ? user.name : null) || oldUser?.name || 'موظف مبيعات';
        const receiverName = newUser?.name || 'الزميل';

        // 1. إضافة ملاحظة في الخط الزمني للصفقة
        const transferNote = this.noteRepository.create({
          tenant_id: tenantId,
          lead_id: lead.id,
          author_id: currentUserId || null,
          type: LeadNoteType.GENERAL,
          content: `قام ${senderName} بتحويل العميل المحتمل إلى: ${receiverName}`,
        });
        await this.noteRepository.save(transferNote);

        // 2. إرسال إشعار للموظف الجديد
        const customerName = lead.customer?.name || 'عميل محتمل';
        const transferNotif = this.notificationRepository.create({
          tenant_id: tenantId,
          domain_id: lead.domain_id,
          user_id: targetAssigneeId,
          category: NotificationCategory.FOLLOWUP,
          status: NotificationStatus.UNREAD,
          is_important: true,
          title: `تم تحويل عميل محتمل إليك: ${customerName}`,
          description: `قام الزميل ${senderName} بتحويل العميل المحتمل (${customerName}) إليك لمتابعة الصفقة والتواصل معه.`,
          reference_type: 'lead',
          reference_id: lead.id,
        });
        await this.notificationRepository.save(transferNotif);

        // 3. بث التنبيه اللحظي عبر WebSocket
        if (this.inboxGateway) {
          this.inboxGateway.emitLeadReminder([targetAssigneeId], {
            lead_id: lead.id,
            customer_name: customerName,
            customer_phone: lead.customer?.phone || '',
            reminder_note: `تم تحويل العميل إليك من ${senderName}`,
            assigned_to: targetAssigneeId,
            due_at: lead.follow_up_at,
          });
        }
      } else if (!oldAssignedTo && targetAssigneeId) {
        // استلام عميل غير معين
        const newUser = await this.userRepository.findOne({ where: { id: targetAssigneeId, tenant_id: tenantId } });
        const claimNote = this.noteRepository.create({
          tenant_id: tenantId,
          lead_id: lead.id,
          author_id: currentUserId || null,
          type: LeadNoteType.GENERAL,
          content: `قام ${newUser?.name || 'الموظف'} باستلام ومتابعة العميل المحتمل`,
        });
        await this.noteRepository.save(claimNote);
      }
    }

    if (updateDto.stage) {
      lead.stage = updateDto.stage;
      if (updateDto.stage === LeadStage.CONVERTED) {
        if (updateDto.closed_by) {
          lead.closed_by = updateDto.closed_by;
        } else if (!lead.closed_by) {
          lead.closed_by = lead.assigned_to || null;
        }
        lead.closed_at = new Date();
      }
    }
    if (updateDto.closed_by !== undefined) {
      lead.closed_by = updateDto.closed_by;
      if (!lead.closed_at) lead.closed_at = new Date();
    }
    if (updateDto.priority) {
      lead.priority = updateDto.priority;
    }
    if (updateDto.source !== undefined) {
      lead.source = updateDto.source;
    }
    if (updateDto.close_reason !== undefined) {
      lead.close_reason = updateDto.close_reason;
    }
    if (updateDto.follow_up_at !== undefined) {
      const newFollowup = updateDto.follow_up_at
        ? new Date(updateDto.follow_up_at)
        : null;
      if (lead.follow_up_at?.getTime() !== newFollowup?.getTime()) {
        lead.reminder_sent_at = null;
      }
      lead.follow_up_at = newFollowup;
    }
    if (updateDto.reminder_note !== undefined) {
      lead.reminder_note = updateDto.reminder_note;
    }

    await this.leadRepository.save(lead);
    // Read without the user, who may have just given the lead to someone else.
    const updatedLead = await this.findOne(tenantId, id);

    // حساب الفروقات الدقيقة (Field-level diff)
    const changedFieldsOld: Record<string, any> = {};
    const changedFieldsNew: Record<string, any> = {};
    const newSnapshot: Record<string, any> = {
      domain_id: updatedLead.domain_id,
      customer_id: updatedLead.customer_id,
      assigned_to: updatedLead.assigned_to,
      stage: updatedLead.stage,
      priority: updatedLead.priority,
      source: updatedLead.source,
      close_reason: updatedLead.close_reason,
    };

    for (const key of Object.keys(oldSnapshot)) {
      if (oldSnapshot[key] !== newSnapshot[key]) {
        changedFieldsOld[key] = oldSnapshot[key];
        changedFieldsNew[key] = newSnapshot[key];
      }
    }

    if (Object.keys(changedFieldsNew).length > 0) {
      const isAssignOnly = Boolean(changedFieldsNew['assigned_to'] && Object.keys(changedFieldsNew).length === 1);
      void this.auditLogService.log(
        tenantId,
        {
          user_id: currentUserId,
          action: isAssignOnly ? AuditLogAction.ASSIGN : AuditLogAction.UPDATE,
          entity_type: 'lead',
          domain_id: updatedLead.domain_id,
          entity_id: updatedLead.id,
          entity_name: updatedLead.customer?.name || updatedLead.id,
          module: 'leads',
          description: isAssignOnly
            ? `تم تعيين العميل المحتمل (${updatedLead.customer?.name || updatedLead.id}) إلى ${updatedLead.assignedTo?.name || 'غير محدد'}`
            : `تم تحديث بيانات العميل المحتمل (${updatedLead.customer?.name || updatedLead.id})`,
          old_values: changedFieldsOld,
          new_values: changedFieldsNew,
        },
      );
    }

    return updatedLead;
  }

  /**
   * نقل مرحلة الكانبان وإضافة نشاط تلقائي في الـ Timeline
   */
  async changeStage(
    tenantId: string,
    id: string,
    changeStageDto: ChangeLeadStageDto,
    user?: any,
  ): Promise<Lead> {
    const lead = await this.findOne(tenantId, id, user);
    const authorId = this.getUserId(user);
    const oldStage = lead.stage;
    const newStage = changeStageDto.stage;

    lead.stage = newStage;
    if (newStage === LeadStage.CONVERTED) {
      lead.closed_by = changeStageDto.closed_by || authorId || lead.assigned_to || null;
      lead.closed_at = new Date();
    }
    if (changeStageDto.close_reason) {
      lead.close_reason = changeStageDto.close_reason;
    }

    await this.leadRepository.save(lead);

    // إذا قام المستخدم بإدخال ملاحظة يدوية أثناء تغيير المرحلة، تُحفظ فقط كملاحظة عامة
    if (changeStageDto.note && changeStageDto.note.trim()) {
      await this.noteRepository.save(
        this.noteRepository.create({
          tenant_id: tenantId,
          lead_id: lead.id,
          author_id: authorId || null,
          type: LeadNoteType.GENERAL,
          content: changeStageDto.note.trim(),
        }),
      );
    }

    void this.auditLogService.log(
      tenantId,
      {
        user_id: authorId,
        action: AuditLogAction.STAGE_CHANGE,
        entity_type: 'lead',
        domain_id: lead.domain_id,
        entity_id: lead.id,
        entity_name: lead.customer?.name || lead.id,
        module: 'leads',
        description: `تم تغيير مرحلة العميل المحتمل (${lead.customer?.name || lead.id}) من ${this.formatStageLabel(oldStage)} إلى ${this.formatStageLabel(newStage)}`,
        old_values: { stage: oldStage },
        new_values: { stage: newStage, close_reason: changeStageDto.close_reason },
      },
    );

    return this.findOne(tenantId, id, user);
  }

  /**
   * إضافة ملاحظة جديدة في الـ Timeline
   */
  async addNote(
    tenantId: string,
    leadId: string,
    noteDto: CreateLeadNoteDto,
    user?: any,
  ): Promise<LeadNote> {
    await this.findOne(tenantId, leadId, user);
    const authorId = this.getUserId(user);

    const note = this.noteRepository.create({
      tenant_id: tenantId,
      lead_id: leadId,
      author_id: authorId || null,
      type: noteDto.type || LeadNoteType.GENERAL,
      content: noteDto.content.trim(),
    });

    return this.noteRepository.save(note);
  }

  /**
   * استرجاع جميع ملاحظات الـ Timeline الخاصة بصفقة
   */
  async getNotes(tenantId: string, leadId: string, user?: any): Promise<LeadNote[]> {
    await this.findOne(tenantId, leadId, user);

    const notes = await this.noteRepository.find({
      where: { lead_id: leadId, tenant_id: tenantId },
      relations: { author: true },
      order: { created_at: 'ASC' },
    });

    return notes.filter(
      (n) => n.type !== LeadNoteType.STATUS_CHANGE && !n.content.startsWith('تم تغيير المرحلة'),
    );
  }

  /**
   * حذف صفقة
   */
  async remove(tenantId: string, id: string, user?: any): Promise<void> {
    if (this.isSalesRep(user)) {
      throw new ForbiddenException('غير مصرح لموظف المبيعات بحذف العملاء المحتملين');
    }
    const authorId = this.getUserId(user);
    const lead = await this.findOne(tenantId, id, user);
    await this.queue.assertMayLeave(tenantId, id, user);
    const leadCustomerName = lead.customer?.name || id;
    await this.leadRepository.remove(lead);

    void this.auditLogService.log(
      tenantId,
      {
        user_id: authorId,
        action: AuditLogAction.DELETE,
        entity_type: 'lead',
        domain_id: lead.domain_id,
        entity_id: id,
        entity_name: leadCustomerName,
        module: 'leads',
        description: `تم حذف العميل المحتمل (${leadCustomerName})`,
      },
    );
  }

  /** A sold lead stays with its orders. */
  private async assertCanMove(lead: Lead): Promise<void> {
    if (await this.customersService.hasOrdersOfLead(lead.tenant_id, lead.id))
      throw new BadRequestException('لا يمكن نقل عميل محتمل له طلبات إلى مجال آخر');
    if (await this.interests.hasAny(lead))
      throw new BadRequestException('أزل خدمات العميل المحتمل أولاً، لأنها تتبع مجاله الحالي');
  }

  private formatStageLabel(stage: LeadStage): string {
    const stageMap: Record<LeadStage, string> = {
      [LeadStage.NEW]: 'جديد',
      [LeadStage.INTERESTED]: 'مهتم',
      [LeadStage.NEGOTIATION]: 'تفاوض',
      [LeadStage.CONVERTED]: 'تم التحويل',
      [LeadStage.CLOSED]: 'مغلق',
    };
    return stageMap[stage] || stage;
  }

  /**
   * توليد نموذج إكسيل القياسي لاستيراد العملاء المحتملين
   */
  async generateLeadsExcelTemplate(tenantId: string): Promise<Buffer> {
    const domains = (await this.domainsService.findAll(tenantId)).filter(({ is_active }) => is_active);
    const servicesOf = (index: number) =>
      (domains[index]?.services ?? []).filter(({ is_active }) => is_active).map(({ name }) => name);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Hala CRM';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('عملاء محتملون', {
      views: [{ rightToLeft: true }],
    });

    sheet.columns = [
      { header: 'اسم العميل *', key: 'customer_name', width: 22 },
      { header: 'رقم الهاتف *', key: 'phone', width: 20 },
      { header: 'البريد الإلكتروني', key: 'email', width: 24 },
      { header: 'المدينة', key: 'city', width: 16 },
      { header: 'الدولة', key: 'country', width: 14 },
      { header: 'مصدر العميل', key: 'source', width: 18 },
      { header: 'الأولوية (منخفضة/متوسطة/عالية)', key: 'priority', width: 25 },
      { header: 'المرحلة (جديد/مهتم/تفاوض)', key: 'stage', width: 22 },
      { header: 'الموظف المسؤول (البريد أو الاسم)', key: 'assigned_to', width: 28 },
      { header: 'القيمة التقديرية', key: 'estimated_value', width: 18 },
      { header: 'ملاحظات أولية', key: 'notes', width: 32 },
      { header: 'المجال', key: 'domain', width: 22 },
      { header: 'الخدمات (افصل بينها بفاصلة)', key: 'services', width: 36 },
    ];

    // Style the header row
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E40AF' }, // Blue 800
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 28;

    // Add illustrative sample rows
    sheet.addRow({
      customer_name: 'سامر الحلبي',
      phone: '+90 532 000 01 42',
      email: 'samer@example.com',
      city: 'إسطنبول',
      country: 'تركيا',
      source: 'إعلانات فيسبوك',
      priority: 'عالية',
      stage: 'جديد',
      assigned_to: '',
      estimated_value: 120,
      notes: 'يفضل التواصل مساءً',
      domain: domains[0]?.name ?? '',
      services: servicesOf(0).slice(0, 2).join('، '),
    });

    sheet.addRow({
      customer_name: 'طارق النجار',
      phone: '+966 50 000 0188',
      email: '',
      city: 'الرياض',
      country: 'السعودية',
      source: 'توصية صديق',
      priority: 'متوسطة',
      stage: 'مهتم',
      assigned_to: '',
      estimated_value: 80,
      notes: 'يستفسر عن الأسعار وطريقة الدفع',
      domain: (domains[1] ?? domains[0])?.name ?? '',
      services: servicesOf(domains[1] ? 1 : 0).slice(0, 1).join('، '),
    });

    // The names that the import accepts.
    const names = workbook.addWorksheet('المجالات والخدمات', { views: [{ rightToLeft: true }] });
    names.columns = [{ header: 'المجال', width: 28 }, { header: 'الخدمة', width: 40 }];
    names.getRow(1).font = { bold: true };
    domains.forEach((domain, index) => {
      const services = servicesOf(index);
      for (const service of services.length ? services : ['']) names.addRow([domain.name, service]);
    });

    for (let r = 2; r <= 3; r++) {
      const row = sheet.getRow(r);
      row.font = { size: 10 };
      row.alignment = { vertical: 'middle', horizontal: 'right' };
      row.height = 22;
    }

    const uint8Array = await workbook.xlsx.writeBuffer();
    return Buffer.from(uint8Array);
  }

  /**
   * استيراد العملاء المحتملين دفعة واحدة من ملف إكسيل
   */
  async bulkImportLeads(
    tenantId: string,
    currentUser: any,
    fileBuffer: Buffer,
    options?: {
      default_assigned_to?: string;
      default_stage?: string;
      domain_id?: string;
    },
  ): Promise<{
    totalProcessed: number;
    importedCount: number;
    skippedCount: number;
    failedCount: number;
    autoGeoResolvedCount?: number;
    errors: string[];
  }> {
    if (this.isSalesRep(currentUser)) {
      throw new ForbiddenException('غير مصرح لموظف المبيعات باستيراد العملاء المحتملين دفعة واحدة');
    }

    const domains = await this.domainsService.findAll(tenantId);
    const active = domains.filter(({ is_active }) => is_active);
    if (!active.length) throw new BadRequestException('لا يوجد مجال متاح لك؛ يرجى مراجعة مدير النظام');
    // Rows may name their own domain, so with several domains a default is not required.
    const defaultDomainId = options?.domain_id
      ? await this.domainsService.forNewRecord(tenantId, options.domain_id)
      : active.length === 1 ? active[0].id : null;
    const currentUserId = this.getUserId(currentUser);
    const isSupervisor = this.isSalesSupervisor(currentUser);
    let allowedTeamUserIds: string[] = [];
    if (isSupervisor && currentUserId) {
      allowedTeamUserIds = await this.getSupervisedTeamUserIds(tenantId, currentUserId);
    }

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(fileBuffer as any);
    } catch {
      throw new BadRequestException('تعذرت قراءة الملف؛ احفظه بصيغة xlsx وحاول مرة أخرى');
    }

    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new BadRequestException('ملف الإكسيل فارغ أو لا يحتوي على صفحات عمل');
    }

    let totalProcessed = 0;
    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const errors: string[] = [];

    // Preload tenant users for mapping assigned_to by email or name
    const allUsers = await this.userRepository.find({
      where: { tenant_id: tenantId, is_active: true },
    });
    const userMapByEmail = new Map<string, User>();
    const userMapByName = new Map<string, User>();
    for (const u of allUsers) {
      userMapByEmail.set(u.email.toLowerCase().trim(), u);
      userMapByName.set(u.name.toLowerCase().trim(), u);
    }

    // Default assigned_to validation
    let defaultAssignedTo: string | null = null;
    if (options?.default_assigned_to && options.default_assigned_to !== 'unassigned') {
      const targetUser = allUsers.find((u) => u.id === options.default_assigned_to);
      if (targetUser) {
        if (isSupervisor && !allowedTeamUserIds.includes(targetUser.id)) {
          throw new ForbiddenException('لا يمكنك إسناد العملاء إلا لأعضاء فريقك المشرف عليهم فقط');
        }
        if (defaultDomainId) await this.domainsService.assertMember(tenantId, defaultDomainId, targetUser.id);
        defaultAssignedTo = targetUser.id;
      }
    }
    const members = new Map<string, Set<string>>();
    const membersOf = async (domainId: string) => {
      if (!members.has(domainId))
        members.set(domainId, await this.domainsService.membersAmong(tenantId, domainId, allUsers.map(({ id }) => id)));
      return members.get(domainId)!;
    };
    const importedByDomain = new Map<string, number>();

    // Default stage fallback
    let defaultStage = LeadStage.NEW;
    if (options?.default_stage && Object.values(LeadStage).includes(options.default_stage as LeadStage)) {
      defaultStage = options.default_stage as LeadStage;
    }

    const stageMap: Record<string, LeadStage> = {
      'جديد': LeadStage.NEW,
      'new': LeadStage.NEW,
      'مهتم': LeadStage.INTERESTED,
      'interested': LeadStage.INTERESTED,
      'تفاوض': LeadStage.NEGOTIATION,
      'negotiation': LeadStage.NEGOTIATION,
      'تم التحويل': LeadStage.CONVERTED,
      'converted': LeadStage.CONVERTED,
      'مغلق': LeadStage.CLOSED,
      'closed': LeadStage.CLOSED,
    };

    const priorityMap: Record<string, LeadPriority> = {
      'منخفضة': LeadPriority.LOW,
      'low': LeadPriority.LOW,
      'متوسطة': LeadPriority.MEDIUM,
      'medium': LeadPriority.MEDIUM,
      'عالية': LeadPriority.HIGH,
      'high': LeadPriority.HIGH,
      'حرجة': LeadPriority.URGENT,
      'عاجلة': LeadPriority.URGENT,
      'urgent': LeadPriority.URGENT,
    };

    const rowCount = sheet.rowCount;

    for (let r = 2; r <= rowCount; r++) {
      const row = sheet.getRow(r);
      if (!row || !row.hasValues) continue;

      const customerName = cellText(row, 1);
      const rawPhoneCell = cellText(row, 2);

      if (!customerName && !rawPhoneCell) {
        continue;
      }

      totalProcessed++;

      try {
        if (!customerName) {
          throw new Error('اسم العميل مطلوب');
        }
        if (!rawPhoneCell) {
          throw new Error('رقم الهاتف مطلوب');
        }

        const phone = await this.geoService.phone(tenantId, rawPhoneCell);
        if (phone.length < 8) {
          throw new Error(`رقم الهاتف غير صالح (${rawPhoneCell})`);
        }

        const domain = domainOfRow(domains, cellText(row, 12), defaultDomainId);
        const services = servicesOfRow(domain, cellText(row, 13));
        const domainId = domain.id;
        const domainMembers = await membersOf(domainId);

        const email = cellText(row, 3) || null;
        const city = cellText(row, 4) || null;
        const countryText = cellText(row, 5);
        const country = countryText ? findCountry(countryText) : countryOfPhone(phone);
        if (countryText && !country) throw new Error(`الدولة "${countryText}" غير معروفة`);
        const rawSource = cellText(row, 6);
        const rawPriority = cellText(row, 7).toLowerCase();
        const rawStage = cellText(row, 8).toLowerCase();
        const rawAssignedTo = cellText(row, 9);
        const rawEstimatedValue = Number(cellText(row, 10)) || null;
        const notes = cellText(row, 11);

        // Check if customer exists in this tenant
        let customer = await acrossDomains(() =>
          this.customerRepository.findOne({ where: { tenant_id: tenantId, phone } }),
        );

        if (customer) {
          await addToDomain(this.customerRepository, customer, domainId);
          // Duplicate policy (Option A approved):
          // Check if customer has an open lead (NEW, INTERESTED, NEGOTIATION)
          const openLead = await this.leadRepository.findOne({
            where: {
              tenant_id: tenantId,
              domain_id: domainId,
              customer_id: customer.id,
              stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
            },
          });

          if (openLead) {
            skippedCount++;
            errors.push(`الصف ${r}: تخطي العميل (${customerName} - ${phone}) — يوجد عميل محتمل مفتوح قيد المتابعة مسبقاً`);
            continue;
          }

          // Fill in what is missing
          if (email && !customer.email) customer.email = email;
          if (city && !customer.city) customer.city = city;
          if (country && !customer.country) {
            customer.country = country.code;
            customer.timezone = country.timezone;
          }
          await this.customerRepository.save(customer);
        } else {
          // Create new customer
          customer = this.customerRepository.create({
            tenant_id: tenantId,
            domain_ids: [domainId],
            name: customerName,
            phone,
            email,
            city,
            country: country?.code ?? null,
            timezone: country?.timezone ?? null,
            source: rawSource || 'استيراد إكسيل',
          });
          customer = await this.customerRepository.save(customer);
        }

        // Determine assigned user
        let assignedToUserId: string | null = defaultAssignedTo;
        if (assignedToUserId && !domainMembers.has(assignedToUserId)) {
          assignedToUserId = null;
          errors.push(`الصف ${r}: الموظف الافتراضي ليس عضواً في مجال ${domain.name}، تم الاستيراد دون موظف`);
        }
        if (rawAssignedTo) {
          const matchedUser =
            userMapByEmail.get(rawAssignedTo.toLowerCase()) ||
            userMapByName.get(rawAssignedTo.toLowerCase());
          if (matchedUser) {
            if (isSupervisor && !allowedTeamUserIds.includes(matchedUser.id)) {
              errors.push(`الصف ${r}: الموظف (${rawAssignedTo}) ليس ضمن فريقك، تم استخدام الموظف الافتراضي`);
            } else if (!domainMembers.has(matchedUser.id)) {
              errors.push(`الصف ${r}: الموظف (${rawAssignedTo}) ليس عضواً في المجال، تم استخدام الموظف الافتراضي`);
            } else {
              assignedToUserId = matchedUser.id;
            }
          }
        }

        // Determine stage & priority
        const stage = stageMap[rawStage] || defaultStage;
        const priority = priorityMap[rawPriority] || LeadPriority.MEDIUM;
        const source = rawSource || 'استيراد إكسيل';

        // Create Lead
        const lead: Partial<Lead> = {
          tenant_id: tenantId,
          domain_id: domainId,
          customer_id: customer.id,
          assigned_to: assignedToUserId,
          stage,
          priority,
          source,
          estimated_value: rawEstimatedValue,
        };

        // Add initial note if provided or note about import
        const noteContent = notes ? `ملاحظات الاستيراد: ${notes}` : `تم استيراد العميل المحتمل من ملف إكسيل`;
        await this.leadRepository.transaction(async () => {
          const savedLead = await this.leadRepository.save(this.leadRepository.create(lead));
          if (services.length) await this.interests.set(savedLead, services, currentUserId);
          await this.noteRepository.save(
            this.noteRepository.create({
              tenant_id: tenantId,
              lead_id: savedLead.id,
              author_id: currentUserId || null,
              type: LeadNoteType.GENERAL,
              content: noteContent,
            }),
          );
        });

        importedByDomain.set(domainId, (importedByDomain.get(domainId) ?? 0) + 1);
        importedCount++;
      } catch (err: any) {
        failedCount++;
        errors.push(`الصف ${r}: ${err.message || 'خطأ غير متوقع'}`);
      }
    }

    // One entry for each domain, since only its members see it.
    for (const [domain_id, imported] of importedByDomain.size ? importedByDomain : [[defaultDomainId, 0] as const])
      void this.auditLogService.log(tenantId, {
        user_id: currentUserId,
        action: AuditLogAction.CREATE,
        domain_id: domain_id ?? undefined,
        entity_type: 'leads_bulk_import',
        entity_id: tenantId,
        entity_name: `استيراد إكسيل (${imported} عميل محتمل)`,
        module: 'leads',
        description: `تم استيراد ${imported} عميل محتمل من ملف إكسيل (صفوف الملف: ${totalProcessed}، المكرر: ${skippedCount}، المرفوض: ${failedCount})`,
        new_values: {
          imported_count: imported,
          skipped_count: skippedCount,
          failed_count: failedCount,
          total_processed: totalProcessed,
        },
      });

    return {
      totalProcessed,
      importedCount,
      skippedCount,
      failedCount,
      errors,
    };
  }

  /**
   * تأجيل موعد تذكير العميل المحتمل بعدد محدد من الدقائق
   */
  async snoozeReminder(
    tenantId: string,
    id: string,
    minutes: number,
    user?: any,
  ): Promise<Lead> {
    const lead = await this.findOne(tenantId, id, user);
    const now = new Date();
    const newFollowup = new Date(now.getTime() + minutes * 60 * 1000);
    lead.follow_up_at = newFollowup;
    lead.reminder_sent_at = null;
    await this.leadRepository.save(lead);

    const authorId = typeof user === 'string' ? user : user?.id;
    void this.auditLogService.log(tenantId, {
      user_id: authorId,
      action: AuditLogAction.UPDATE,
      entity_type: 'lead',
      domain_id: lead.domain_id,
      entity_id: lead.id,
      entity_name: lead.customer?.name || lead.id,
      module: 'leads',
      description: `تم تأجيل موعد تذكير العميل المحتمل لمدة ${minutes} دقيقة إلى ${newFollowup.toISOString()}`,
    });

    return this.findOne(tenantId, id, user);
  }

  /**
   * تأكيد إتمام المتابعة وإلغاء تنبيه التذكير للعميل
   */
  async completeReminder(
    tenantId: string,
    id: string,
    user?: any,
  ): Promise<Lead> {
    const lead = await this.findOne(tenantId, id, user);
    lead.follow_up_at = null;
    lead.reminder_sent_at = new Date();
    lead.reminder_note = null;
    await this.leadRepository.save(lead);

    const authorId = typeof user === 'string' ? user : user?.id;
    void this.auditLogService.log(tenantId, {
      user_id: authorId,
      action: AuditLogAction.UPDATE,
      entity_type: 'lead',
      domain_id: lead.domain_id,
      entity_id: lead.id,
      entity_name: lead.customer?.name || lead.id,
      module: 'leads',
      description: 'تم تسجيل إتمام المتابعة بنجاح وإلغاء التنبيه',
    });

    return this.findOne(tenantId, id, user);
  }

  /**
   * فحص ومزامنة إشعارات تذكير المتابعة المستحقة للعملاء المحتملين
   */
  checkAndSyncLeadReminders(tenantId?: string): Promise<void> {
    return acrossDomains(() => this.syncLeadReminders(tenantId));
  }

  private async syncLeadReminders(tenantId?: string): Promise<void> {
    try {
      const now = new Date();

      const loadDueLeads = () =>
        this.leadRepository.find({
          where: {
            stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])),
            follow_up_at: LessThanOrEqual(now),
            reminder_sent_at: null,
            ...(tenantId ? { tenant_id: tenantId } : {}),
          },
        });
      // The timer has no company; each lead below is then handled within its own.
      const dueLeads = await (tenantId ? loadDueLeads() : runAsSystem(loadDueLeads));
      if (dueLeads.length === 0) return;

      for (const lead of dueLeads) {
        const currentTenantId = lead.tenant_id;
        const customerName = lead.customer?.name || 'العميل المحتمل';
        const customerPhone = lead.customer?.phone || '';
        const reminderNoteText = lead.reminder_note ? ` — ملاحظة: ${lead.reminder_note}` : '';

        // المستلمون: الموظف المسؤول ومشرفه والمدراء، ممن يرى هذا المجال
        const staffRecipients = new Set<string>();
        if (lead.assigned_to) {
          staffRecipients.add(lead.assigned_to);
        }

        const managers = await this.userRepository.find({
          where: {
            tenant_id: currentTenantId,
            role: In([UserRole.ADMIN, UserRole.SALES_SUPERVISOR]),
            is_active: true,
          },
          select: { id: true, role: true },
        });
        const assignee = lead.assigned_to
          ? await this.userRepository.findOne({ where: { id: lead.assigned_to, tenant_id: currentTenantId } })
          : null;
        for (const { id, role } of managers)
          if (role === UserRole.ADMIN || !assignee || assignee.supervisor_id === id) staffRecipients.add(id);

        const title = `⏰ حان موعد تذكير: متابعة ${customerName}`;
        const description = `حان الآن موعد متابعة العميل المحتمل ${customerName} (الهاتف: ${customerPhone})${reminderNoteText}. يرجى التواصل معه الآن.`;

        const recipients = await this.domainsService.membersAmong(
          currentTenantId,
          lead.domain_id,
          [...staffRecipients],
        );
        for (const recipientId of recipients) {
          const notification = this.notificationRepository.create({
            tenant_id: currentTenantId,
            domain_id: lead.domain_id,
            user_id: recipientId,
            title,
            description,
            category: NotificationCategory.FOLLOWUP,
            status: NotificationStatus.UNREAD,
            is_important: true,
            reference_type: 'lead',
            reference_id: lead.id,
          });
          await this.notificationRepository.save(notification);
        }

        // تحديث حالة إرسال التذكير
        lead.reminder_sent_at = now;
        await this.leadRepository.save(lead);

        // بث التنبيه اللحظي عبر WebSocket
        if (this.inboxGateway) {
          this.inboxGateway.emitLeadReminder([...recipients], {
            lead_id: lead.id,
            customer_name: customerName,
            customer_phone: customerPhone,
            reminder_note: lead.reminder_note || null,
            assigned_to: lead.assigned_to,
            due_at: lead.follow_up_at,
          });
        }
      }
    } catch {
      // عدم تعطيل الطلبات في حالة الخطأ بالخلفية
    }
  }
}
