import { randomInt, randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { fileStore } from '../../common/storage';
import {
  acrossDomains, Contains, In, InjectRepository, LessThan, LessThanOrEqual, MoreThanOrEqual, Not, Repository, runAsSystem, Where,
} from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { addToDomain } from '../customers/customer-domains';
import { CustomersService } from '../customers/customers.service';
import { Customer } from '../customers/entities/customer.entity';
import { DomainsService } from '../domains/domains.service';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { InvoiceSenders, MailService } from '../mail/mail.service';
import { Notification, NotificationCategory, NotificationStatus } from '../notifications/entities/notification.entity';
import { InvoiceData } from '../pdf/invoice';
import { PdfService } from '../pdf/pdf.service';
import { TenantsService } from '../tenants/tenants.service';
import { User, UserRole } from '../users/entities/user.entity';
import { AddExtraItemDto } from './dto/add-extra-item.dto';
import { AddPaymentDto } from './dto/add-payment.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { RenewalFilter, SearchOrdersDto } from './dto/search-orders.dto';
import { SendInvoiceEmailDto } from './dto/send-invoice-email.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { Order, OrderStatus } from './entities/order.entity';
import { Payment, PaymentStatus } from './entities/payment.entity';
import { OrderItemsService } from './order-items.service';
import { historicalTemplate, orderOfRow } from './orders-sheet';

const DAY = 24 * 60 * 60 * 1000;

const statusNames: Record<OrderStatus, string> = {
  [OrderStatus.NEW]: 'جديد',
  [OrderStatus.IN_PROGRESS]: 'قيد التنفيذ',
  [OrderStatus.COMPLETED]: 'مكتمل',
  [OrderStatus.CANCELLED]: 'ملغي',
};

const isClosed = (status?: OrderStatus) => status === OrderStatus.COMPLETED || status === OrderStatus.CANCELLED;

/** Orders whose recurring services still have to be renewed. */
export const renewable = { status: Not(OrderStatus.CANCELLED), renewed_by_id: null } satisfies Where<Order>;

@Injectable()
export class OrdersService {
  constructor(
    @InjectRepository(Order) private readonly orderRepository: Repository<Order>,
    @InjectRepository(Payment) private readonly paymentRepository: Repository<Payment>,
    @InjectRepository(Customer) private readonly customerRepository: Repository<Customer>,
    @InjectRepository(Lead) private readonly leadRepository: Repository<Lead>,
    @InjectRepository(Notification) private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(User) private readonly userRepository: Repository<User>,
    private readonly items: OrderItemsService,
    private readonly customers: CustomersService,
    private readonly tenants: TenantsService,
    private readonly domainsService: DomainsService,
    private readonly pdf: PdfService,
    private readonly mailService: MailService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // ---------------------------------------------------------------- Who may see what

  private getUserId(user: any): string | null {
    return user?.sub || user?.id || user?.userId || null;
  }

  private hasRole(user: any, role: UserRole): boolean {
    return (user?.role || '').toLowerCase() === role;
  }

  private async getSupervisedTeamUserIds(tenantId: string, supervisorId: string): Promise<string[]> {
    const team = await this.userRepository.find({
      where: { tenant_id: tenantId, supervisor_id: supervisorId },
      select: { id: true },
    });
    return [supervisorId, ...team.map((m) => m.id)];
  }

  /** Which orders a user may see within their domains. */
  private async visibility(tenantId: string, user?: any): Promise<Where<Order>[]> {
    const userId = this.getUserId(user);
    if (!userId) return [];
    if (this.hasRole(user, UserRole.SALES_REP)) return [{ or: [{ assigned_to: userId }, { fetched_by_user_id: userId }] }];
    if (!this.hasRole(user, UserRole.SALES_SUPERVISOR)) return [];
    const team = In(await this.getSupervisedTeamUserIds(tenantId, userId));
    return [{ or: [{ assigned_to: team }, { fetched_by_user_id: team }] }];
  }

  /** The IDs of these orders, for lists of records that belong to orders. */
  async visibleIds(tenantId: string, user?: any): Promise<string[]> {
    const orders = await this.orderRepository.find({
      where: { tenant_id: tenantId, and: await this.visibility(tenantId, user) },
      select: { id: true },
    });
    return orders.map(({ id }) => id);
  }

  /** A proof that belongs to an order opens only for those who may see the order. */
  async assertProofIsVisible(tenantId: string, fileName: string, user?: any): Promise<void> {
    const payment_proof_url = Contains(`/proof/${fileName}`);
    const owner = await runAsSystem(() => this.orderRepository.findOne({ where: { payment_proof_url } }));
    if (!owner) return;
    const visible = await this.orderRepository.count({
      where: { id: owner.id, tenant_id: tenantId, and: await this.visibility(tenantId, user) },
    });
    if (!visible) throw new NotFoundException('ملف إثبات الدفع غير موجود');
  }

  /** The employee a new order is for: as asked, within what the user may decide, or else the one of the lead or the user. */
  private async assigneeOf(
    tenantId: string, domainId: string, asked: string | undefined, lead: Lead | null, user: any,
  ): Promise<string | null> {
    const userId = this.getUserId(user);
    if (this.hasRole(user, UserRole.SALES_REP)) return userId;
    if (this.hasRole(user, UserRole.SALES_SUPERVISOR) && userId) {
      if (asked && !(await this.getSupervisedTeamUserIds(tenantId, userId)).includes(asked))
        throw new BadRequestException('لا يمكنك إسناد الطلب إلا لنفسك أو لأحد موظفي فريقك');
      return asked ?? userId;
    }
    if (asked) return asked;
    const owner = lead?.assigned_to;
    if (owner && (await this.domainsService.membersAmong(tenantId, domainId, [owner])).has(owner)) return owner;
    return userId;
  }

  // ---------------------------------------------------------------- New orders

  /** With `quiet`, for many orders at once: no e-mail, no audit entry and no look-up of addresses. */
  async create(tenantId: string, dto: CreateOrderDto, user?: any, { quiet = false } = {}): Promise<Order> {
    const userId = this.getUserId(user);
    const renewed = dto.renewal_of ? await this.toRenew(tenantId, dto.renewal_of, user) : null;
    const lead = dto.lead_id
      ? await this.leadRepository.findOne({ where: { id: dto.lead_id, tenant_id: tenantId } })
      : null;
    if (dto.lead_id && !lead) throw new BadRequestException('العميل المحتمل المحدد غير موجود');
    const fixedDomain = lead?.domain_id ?? renewed?.domain_id;
    if (fixedDomain && dto.domain_id && dto.domain_id !== fixedDomain)
      throw new BadRequestException('الطلب يجب أن يكون في مجال العميل المحتمل نفسه');
    if (lead && renewed && lead.domain_id !== renewed.domain_id)
      throw new BadRequestException('الطلب المجدد والعميل المحتمل في مجالين مختلفين');
    const domainId = await this.domainsService.forNewRecord(tenantId, fixedDomain ?? dto.domain_id);

    const isHistorical = Boolean(dto.is_historical);
    const startsAt = dto.starts_at ? new Date(dto.starts_at) : new Date();
    const status = dto.status ?? (isHistorical ? OrderStatus.COMPLETED : OrderStatus.NEW);
    const assignedTo = await this.assigneeOf(tenantId, domainId, dto.assigned_to, lead, user);
    await this.domainsService.assertMember(tenantId, domainId, assignedTo);

    const items = await this.items.build(
      { tenant_id: tenantId, domain_id: domainId, starts_at: startsAt }, dto.items, [], { allowStopped: isHistorical },
    );
    const order = this.orderRepository.create({
      tenant_id: tenantId,
      domain_id: domainId,
      lead_id: lead?.id ?? null,
      assigned_to: assignedTo,
      fetched_by_user_id: this.hasRole(user, UserRole.SALES_REP) ? userId : (dto.fetched_by_user_id ?? userId),
      closed_by_user_id: dto.closed_by_user_id ?? (isClosed(status) ? userId : null),
      created_by_role: user?.role || null,
      order_number: this.number('ORD'),
      currency: (await this.tenants.findOne(tenantId)).currency,
      payment_method: dto.payment_method?.trim() || null,
      status,
      starts_at: startsAt,
      notes: dto.notes ?? null,
      payment_proof_url: dto.payment_proof_url || null,
      is_historical: isHistorical,
      historical_order_date: isHistorical ? startsAt : null,
      extra_items: this.extraItems(dto.extra_items),
    });
    this.items.summarize(order, items);
    const paid = dto.paid_amount ?? order.total_amount;
    if (paid > order.total_amount) throw new BadRequestException('المبلغ المدفوع أكبر من إجمالي الطلب');

    const customer = await this.customerFor(tenantId, domainId, dto, lead, renewed, !quiet);
    if (renewed && renewed.customer_id !== customer.id)
      throw new BadRequestException('التجديد يجب أن يكون للعميل نفسه');
    order.customer_id = customer.id;

    // The order is stored together with everything that depends on it, or not at all.
    await this.orderRepository.transaction(async () => {
      await this.orderRepository.save(order);
      await this.items.store(order.id, items);
      if (lead) {
        lead.stage = LeadStage.CONVERTED;
        lead.closed_by = assignedTo || lead.assigned_to || userId;
        lead.closed_at = new Date();
        await this.leadRepository.save(lead);
        await this.items.syncLead(tenantId, lead.id, items.map(({ service_id }) => service_id), userId);
      }
      if (renewed) await this.orderRepository.update({ id: renewed.id, tenant_id: tenantId }, { renewed_by_id: order.id });
      if (paid > 0) {
        await this.paymentRepository.save(
          this.paymentRepository.create({
            tenant_id: tenantId,
            order_id: order.id,
            invoice_number: this.number('INV'),
            amount: paid,
            status: PaymentStatus.PAID,
            payment_method: order.payment_method ?? 'غير محدد',
            payment_date: isHistorical ? startsAt : new Date(),
          }),
        );
      }
    });

    const created = await this.findOne(tenantId, order.id, user);
    if (quiet) return created;
    const services = items.map(({ name }) => name).join('، ');
    this.record(order, user, AuditLogAction.CREATE, `إنشاء الطلب #${order.order_number} (${services}) بقيمة ${order.total_amount} ${order.currency}`, {
      new_values: { order_number: order.order_number, services, total_amount: order.total_amount, currency: order.currency, status },
    });
    const email = created.customer?.email?.trim();
    // An order is not lost because its e-mail cannot be sent.
    if (!isHistorical && email?.includes('@'))
      void this.sendInvoiceEmail(tenantId, order.id, { recipientEmail: email }, user).catch(() => undefined);
    return created;
  }

  private async toRenew(tenantId: string, id: string, user: any): Promise<Order> {
    const order = await this.findOne(tenantId, id, user);
    if (!order.expires_at) throw new BadRequestException('لا توجد في الطلب خدمة متجددة');
    if (order.status === OrderStatus.CANCELLED) throw new BadRequestException('لا يمكن تجديد طلب ملغي');
    if (order.renewed_by_id) throw new BadRequestException('تم تجديد هذا الطلب من قبل');
    return order;
  }

  private async customerFor(
    tenantId: string, domainId: string, dto: CreateOrderDto, lead: Lead | null, renewed: Order | null, lookUpAddress: boolean,
  ): Promise<Customer> {
    const id = dto.customer_id ?? (dto.customer ? undefined : (lead?.customer_id ?? renewed?.customer_id));
    if (!id && dto.customer?.phone.trim()) return this.customers.forOrder(tenantId, domainId, dto.customer, lookUpAddress);
    if (!id) throw new BadRequestException('معرف العميل أو رقم هاتفه مطلوب لإنشاء الطلب');
    const customer = await this.customerRepository.findOne({ where: { id, tenant_id: tenantId } });
    if (!customer) throw new BadRequestException('العميل المحدد غير موجود');
    await addToDomain(this.customerRepository, customer, domainId);
    return customer;
  }

  private extraItems(inputs: AddExtraItemDto[] = [], existing: Order['extra_items'] = []): Order['extra_items'] {
    return inputs.map((input) => {
      const old = existing.find(({ id }) => id === input.id);
      return {
        id: old?.id ?? randomUUID(),
        title: input.title.trim(),
        amount: input.amount,
        category: input.category || 'other',
        notes: input.notes?.trim() || '',
        created_at: old?.created_at ?? new Date().toISOString(),
      };
    });
  }

  private number(prefix: string): string {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${prefix}-${date}-${randomInt(100_000, 1_000_000)}`;
  }

  // ---------------------------------------------------------------- Reading

  async search(tenantId: string, searchDto: SearchOrdersDto, user?: any): Promise<Order[]> {
    void this.checkAndSyncExpiryReminders(tenantId);
    const conditions = await this.visibility(tenantId, user);

    if (searchDto.status) conditions.push({ status: searchDto.status });
    if (searchDto.customer_id) conditions.push({ customer_id: searchDto.customer_id });
    if (searchDto.renewal) {
      const now = new Date();
      const { renewal_reminder_days } = await this.tenants.findOne(tenantId);
      const until = new Date(now.getTime() + renewal_reminder_days * DAY);
      conditions.push(renewable, {
        expires_at: searchDto.renewal === RenewalFilter.EXPIRED ? LessThan(now) : [MoreThanOrEqual(now), LessThanOrEqual(until)],
      });
    }
    if (searchDto.query) {
      const matches = Contains(searchDto.query);
      const customers = await this.customerRepository.find({
        where: { tenant_id: tenantId, or: [{ name: matches }, { phone: matches }] },
        select: { id: true },
      });
      conditions.push({ or: [{ order_number: matches }, { customer_id: In(customers.map(({ id }) => id)) }] });
    }

    return this.orderRepository.find({
      where: { tenant_id: tenantId, and: conditions },
      relations: { customer: true, assignedUser: true, fetchedByUser: true, closedByUser: true, items: true, payments: true },
      order: { created_at: 'DESC', items: { position: 'ASC' } },
    });
  }

  async findOne(tenantId: string, id: string, user?: any): Promise<Order> {
    const order = await this.orderRepository.findOne({
      where: { id, tenant_id: tenantId },
      relations: { customer: true, assignedUser: true, fetchedByUser: true, closedByUser: true, items: true, payments: true },
      order: { items: { position: 'ASC' }, payments: { payment_date: 'ASC' } },
    });
    if (!order) throw new NotFoundException('الطلب غير موجود');

    const userId = this.getUserId(user);
    const limited = this.hasRole(user, UserRole.SALES_REP) || this.hasRole(user, UserRole.SALES_SUPERVISOR);
    if (limited && userId) {
      const own = this.hasRole(user, UserRole.SALES_REP) ? [userId] : await this.getSupervisedTeamUserIds(tenantId, userId);
      if (![order.assigned_to, order.fetched_by_user_id].some((id) => id && own.includes(id)))
        throw new ForbiddenException('ليس لديك صلاحية للوصول إلى هذا الطلب');
    }
    return order;
  }

  // ---------------------------------------------------------------- Changes

  async update(tenantId: string, id: string, dto: UpdateOrderDto, user?: any): Promise<Order> {
    const order = await this.findOne(tenantId, id, user);
    const { customer: customerInput, items: itemInputs, extra_items: extraInputs, starts_at, ...fields } = dto;
    await this.assertMayAssign(order, fields, user);

    const before = { ...order };
    const existing = order.items;
    if (isClosed(dto.status) && !order.closed_by_user_id) order.closed_by_user_id = this.getUserId(user);
    Object.assign(order, fields);
    if (starts_at) order.starts_at = new Date(starts_at);
    if (extraInputs) order.extra_items = this.extraItems(extraInputs, order.extra_items ?? []);

    // A new start moves the end of the services that are there.
    const startChanged = order.starts_at.getTime() !== before.starts_at.getTime();
    const asStored = existing.map(({ id, service_id, unit_price, quantity }) => ({ id, service_id, unit_price, quantity }));
    const items = itemInputs || startChanged
      ? await this.items.build(order, itemInputs ?? asStored, existing, { startChanged })
      : existing;
    this.items.summarize(order, items);
    if (customerInput) await this.customers.change(order.customer, this.customerChanges(customerInput));

    const cancelled = order.status === OrderStatus.CANCELLED && before.status !== OrderStatus.CANCELLED;
    await this.orderRepository.transaction(async () => {
      if (customerInput) await this.customerRepository.save(order.customer);
      await this.orderRepository.save(order);
      if (items !== existing) await this.items.store(order.id, items, existing);
      if (items !== existing || order.status !== before.status) {
        const affected = [...existing, ...items].map(({ service_id }) => service_id);
        await this.items.syncLead(tenantId, order.lead_id, affected, this.getUserId(user));
      }
      if (cancelled) await this.orderRepository.update({ tenant_id: tenantId, renewed_by_id: order.id }, { renewed_by_id: null });
    });

    this.recordChange(before, order, { items: Boolean(itemInputs), customer: Boolean(customerInput), extras: Boolean(extraInputs) }, user);
    return this.findOne(tenantId, id, user);
  }

  private customerChanges({ phone, name, email, city, country, address, lat, lng }: NonNullable<UpdateOrderDto['customer']>) {
    return Object.fromEntries(
      Object.entries({ phone: phone.trim(), name: name?.trim() || undefined, email: email?.trim(), city: city?.trim(), country, address: address?.trim(), lat, lng })
        .filter(([, value]) => value !== undefined),
    );
  }

  private async assertMayAssign(order: Order, fields: UpdateOrderDto, user: any): Promise<void> {
    const userId = this.getUserId(user);
    if (this.hasRole(user, UserRole.SALES_REP)) {
      if (fields.assigned_to && fields.assigned_to !== userId) throw new ForbiddenException('لا يمكنك نقل الطلب إلى موظف آخر');
      delete fields.fetched_by_user_id;
      delete fields.closed_by_user_id;
    }
    if (fields.assigned_to && this.hasRole(user, UserRole.SALES_SUPERVISOR) && userId) {
      const team = await this.getSupervisedTeamUserIds(order.tenant_id, userId);
      if (!team.includes(fields.assigned_to)) throw new ForbiddenException('لا يمكنك إسناد الطلب إلا لأحد موظفي فريقك فقط');
    }
    for (const id of [fields.assigned_to, fields.fetched_by_user_id, fields.closed_by_user_id])
      if (id && !(await this.userRepository.findOne({ where: { id, tenant_id: order.tenant_id } })))
        throw new BadRequestException('الموظف المحدد غير تابع لهذه الشركة');
    if (fields.assigned_to !== order.assigned_to)
      await this.domainsService.assertMember(order.tenant_id, order.domain_id, fields.assigned_to);
  }

  /** What changed, without the personal data of the customer. */
  private recordChange(
    before: Order, order: Order, changed: { items: boolean; customer: boolean; extras: boolean }, user: any,
  ): void {
    const keys = ['assigned_to', 'fetched_by_user_id', 'closed_by_user_id', 'payment_method', 'status', 'starts_at', 'expires_at', 'total_amount'] as const;
    const different = keys.filter((key) => String(before[key] ?? '') !== String(order[key] ?? ''));
    const old_values: Record<string, unknown> = Object.fromEntries(different.map((key) => [key, before[key]]));
    const new_values: Record<string, unknown> = Object.fromEntries(different.map((key) => [key, order[key]]));
    if (changed.items) new_values.items = 'updated';
    if (changed.customer) new_values.customer = 'updated';
    if (changed.extras) new_values.extra_items = 'updated';
    if (Object.keys(new_values).length === 0) return;
    const moved = different.includes('status');
    this.record(
      order, user, moved ? AuditLogAction.STATUS_CHANGE : AuditLogAction.UPDATE,
      moved
        ? `تغيير حالة الطلب #${order.order_number} من '${statusNames[before.status]}' إلى '${statusNames[order.status]}'`
        : `تعديل بيانات الطلب #${order.order_number}`,
      { old_values, new_values },
    );
  }

  async addExtraItem(tenantId: string, orderId: string, dto: AddExtraItemDto, user?: any): Promise<Order> {
    const order = await this.findOne(tenantId, orderId, user);
    return this.update(tenantId, orderId, { extra_items: [...(order.extra_items ?? []), { ...dto, id: undefined }] }, user);
  }

  async removeExtraItem(tenantId: string, orderId: string, itemId: string, user?: any): Promise<Order> {
    const order = await this.findOne(tenantId, orderId, user);
    return this.update(tenantId, orderId, { extra_items: (order.extra_items ?? []).filter(({ id }) => id !== itemId) }, user);
  }

  async addPayment(tenantId: string, orderId: string, dto: AddPaymentDto, user?: any): Promise<Payment> {
    const order = await this.findOne(tenantId, orderId, user);
    const payment = await this.paymentRepository.save(
      this.paymentRepository.create({
        ...dto,
        payment_date: dto.payment_date ? new Date(dto.payment_date) : new Date(),
        tenant_id: tenantId,
        order_id: order.id,
        invoice_number: this.number('INV'),
      }),
    );
    this.record(order, user, AuditLogAction.UPDATE, `تسجيل دفعة ${payment.amount} ${order.currency} على الطلب #${order.order_number}`, {
      new_values: { amount: payment.amount, status: payment.status, payment_method: payment.payment_method },
    });
    return payment;
  }

  async remove(tenantId: string, id: string, user?: any): Promise<void> {
    const order = await this.findOne(tenantId, id, user);
    // Its items and payments go with it.
    await this.orderRepository.transaction(async () => {
      await this.notificationRepository.delete({ tenant_id: tenantId, reference_type: 'order', reference_id: id });
      await this.orderRepository.delete({ id, tenant_id: tenantId });
      await this.items.syncLead(tenantId, order.lead_id, order.items.map(({ service_id }) => service_id));
    });
    // The order is deleted already; a file that stays behind must not turn that into an error.
    if (order.payment_proof_url?.includes('/proof/'))
      await fileStore().remove(`proofs/${path.basename(order.payment_proof_url)}`).catch(() => undefined);
    this.record(order, user, AuditLogAction.DELETE, `حذف الطلب #${order.order_number} نهائياً`);
  }

  private record(
    order: Order, user: any, action: AuditLogAction, description: string,
    values: { old_values?: Record<string, unknown>; new_values?: Record<string, unknown> } = {},
  ): void {
    void this.auditLogService.log(order.tenant_id, {
      user_id: this.getUserId(user) ?? undefined, module: 'orders', action, entity_type: 'Order', domain_id: order.domain_id,
      entity_id: order.id, entity_name: order.order_number, description, ...values,
    });
  }

  // ---------------------------------------------------------------- Renewal reminders

  checkAndSyncExpiryReminders(tenantId: string): Promise<void> {
    // Reminders run beside requests, which must not fail because of them.
    return acrossDomains(() => this.syncExpiryReminders(tenantId)).catch(() => undefined);
  }

  private async syncExpiryReminders(tenantId: string): Promise<void> {
    const now = Date.now();
    const { renewal_reminder_days } = await this.tenants.findOne(tenantId);
    const orders = await this.orderRepository.find({
      where: {
        tenant_id: tenantId, ...renewable,
        expires_at: [MoreThanOrEqual(new Date(now)), LessThanOrEqual(new Date(now + renewal_reminder_days * DAY))],
      },
      relations: { customer: true, items: true },
    });
    if (orders.length === 0) return;
    const admins = await this.userRepository.find({ where: { tenant_id: tenantId, role: UserRole.ADMIN, is_active: true } });

    for (const order of orders) {
      const days = Math.max(0, Math.ceil((order.expires_at!.getTime() - now) / DAY));
      const remaining = days === 0 ? 'اليوم' : days === 1 ? 'غداً' : `خلال ${days} يوماً`;
      const customer = order.customer?.name || 'عميل';
      const services = order.items.filter(({ expires_at }) => expires_at).map(({ name }) => name).join('، ');
      const urgent = days <= 7;
      for (const userId of new Set([...admins.map(({ id }) => id), ...(order.assigned_to ? [order.assigned_to] : [])])) {
        const last = await this.notificationRepository.findOne({
          where: {
            tenant_id: tenantId, user_id: userId, reference_type: 'order', reference_id: order.id, category: NotificationCategory.EXPIRY,
          },
          order: { created_at: 'DESC' },
        });
        // Once when the period begins, and again in the last week.
        if (last && !(urgent && now - last.created_at.getTime() >= 5 * DAY)) continue;
        await this.notificationRepository.save(
          this.notificationRepository.create({
            tenant_id: tenantId,
            domain_id: order.domain_id,
            user_id: userId,
            category: NotificationCategory.EXPIRY,
            title: urgent ? `تنبيه عاجل: خدمة ${customer} تنتهي ${remaining}` : `تذكير تجديد: اقترب انتهاء خدمة ${customer}`,
            description: `تنتهي (${services}) في الطلب ${order.order_number} ${remaining} بتاريخ ${order.expires_at!.toISOString().slice(0, 10)}. يرجى التواصل مع العميل للتجديد.`,
            status: NotificationStatus.UNREAD,
            is_important: urgent,
            reference_type: 'order',
            reference_id: order.id,
          }),
        );
      }
    }
  }

  // ---------------------------------------------------------------- Invoices

  private async invoice(order: Order): Promise<InvoiceData> {
    const paid = order.payments.filter(({ status }) => status === PaymentStatus.PAID).reduce((sum, { amount }) => sum + amount, 0);
    const { customer } = order;
    return {
      seller: await this.tenants.seller(order.tenant_id, await this.domainsService.forInvoice(order.tenant_id, order.domain_id)),
      customer: {
        name: customer.name, phone: customer.phone, email: customer.email, address: customer.address, city: customer.city, country: customer.country,
      },
      number: order.order_number,
      issued_at: order.historical_order_date ?? order.created_at,
      cancelled: order.status === OrderStatus.CANCELLED,
      currency: order.currency,
      items: order.items.map(({ name, duration_months, expires_at, quantity, unit_price, total }) => ({
        name, duration_months, expires_at, quantity, unit_price, total,
      })),
      extras: (order.extra_items ?? []).map(({ title, amount }) => ({ title, amount: Number(amount) })),
      subtotal: order.price,
      total: order.total_amount,
      paid: Math.round(paid * 100) / 100,
      payment_method: order.payment_method,
    };
  }

  async getInvoicePdf(tenantId: string, orderId: string, user?: any): Promise<Buffer> {
    return this.pdf.invoice(await this.invoice(await this.findOne(tenantId, orderId, user)));
  }

  async invoiceSenders(tenantId: string, orderId: string, user?: any): Promise<InvoiceSenders> {
    const order = await this.findOne(tenantId, orderId, user);
    const domain = await this.domainsService.forInvoice(tenantId, order.domain_id);
    return this.mailService.senders(tenantId, domain, this.hasRole(user, UserRole.ADMIN));
  }

  async sendInvoiceEmail(
    tenantId: string, orderId: string, dto: SendInvoiceEmailDto, user?: any,
  ): Promise<{ success: boolean; simulated: boolean; recipient: string; message: string }> {
    const order = await this.findOne(tenantId, orderId, user);
    const recipient = dto.recipientEmail?.trim() || order.customer?.email?.trim();
    if (!recipient?.includes('@'))
      throw new BadRequestException('لا يوجد بريد إلكتروني صالح للعميل. يرجى إدخال بريد المستلم.');

    const { mailboxes, default_id } = await this.invoiceSenders(tenantId, orderId, user);
    const mailboxId = dto.mailbox_id ?? default_id;
    if (mailboxId && !mailboxes.some(({ id }) => id === mailboxId)) throw new BadRequestException('صندوق البريد المحدد غير متاح لك أو متوقف');
    const { simulated } = await this.mailService.sendInvoice(recipient, await this.invoice(order), dto.customMessage, mailboxId ? {
      id: mailboxId, order, user_id: this.getUserId(user), key: `invoice:${dto.client_id ?? randomUUID()}`,
    } : undefined);
    if (!simulated)
      this.record(order, user, AuditLogAction.EMAIL_SENT, `إرسال فاتورة الطلب #${order.order_number} بالبريد الإلكتروني`);
    return {
      success: !simulated,
      simulated,
      recipient,
      message: simulated
        ? 'لم تُرسل الفاتورة: لا يوجد بريد محدد لإرسالها منه. اختر صندوق بريد، أو نزّلها وأرسلها بنفسك.'
        : `تم إرسال الفاتورة إلى ${recipient}`,
    };
  }

  // ---------------------------------------------------------------- Earlier orders from Excel

  async generateHistoricalExcelTemplate(tenantId: string): Promise<Buffer> {
    return historicalTemplate(await this.domainsService.findAll(tenantId));
  }

  async bulkImportHistorical(
    tenantId: string, user: any, file: Buffer, requestedDomainId?: string,
  ): Promise<{ totalProcessed: number; importedCount: number; failedCount: number; errors: string[] }> {
    const domainId = await this.domainsService.forNewRecord(tenantId, requestedDomainId);
    const domain = (await this.domainsService.findAll(tenantId)).find(({ id }) => id === domainId)!;
    const { currency } = await this.tenants.findOne(tenantId);
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(file as never);
    } catch {
      throw new BadRequestException('تعذرت قراءة الملف؛ احفظه بصيغة xlsx وحاول مرة أخرى');
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('ملف الإكسيل فارغ أو لا يحتوي على صفحات عمل');

    let totalProcessed = 0;
    let importedCount = 0;
    const errors: string[] = [];
    for (let number = 2; number <= sheet.rowCount; number++) {
      const row = sheet.getRow(number);
      if (!row.hasValues) continue;
      totalProcessed++;
      try {
        await this.create(tenantId, orderOfRow(row, domain, currency), user, { quiet: true });
        importedCount++;
      } catch (error) {
        errors.push(`الصف ${number}: ${error instanceof Error ? error.message : 'خطأ غير معروف'}`);
      }
    }
    void this.auditLogService.log(tenantId, {
      user_id: this.getUserId(user) ?? undefined, module: 'orders', action: AuditLogAction.CREATE, entity_type: 'orders_bulk_import',
      domain_id: domainId, entity_id: domainId, entity_name: domain.name,
      description: `استيراد ${importedCount} طلب سابق من ملف إكسيل (المرفوض: ${errors.length})`,
    });
    return { totalProcessed, importedCount, failedCount: errors.length, errors };
  }
}
