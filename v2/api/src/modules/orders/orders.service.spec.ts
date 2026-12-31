import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { CustomersService } from '../customers/customers.service';
import { Customer } from '../customers/entities/customer.entity';
import { Service, ServiceType } from '../domains/entities/service.entity';
import { GeoService } from '../geo/geo.service';
import { InterestStatus, LeadInterest } from '../leads/entities/lead-interest.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { MailService } from '../mail/mail.service';
import { Notification } from '../notifications/entities/notification.entity';
import { InvoiceData } from '../pdf/invoice';
import { PdfService } from '../pdf/pdf.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import { TenantsService } from '../tenants/tenants.service';
import { User, UserRole } from '../users/entities/user.entity';
import { CreateOrderDto } from './dto/create-order.dto';
import { RenewalFilter } from './dto/search-orders.dto';
import { OrderItem } from './entities/order-item.entity';
import { Order, OrderStatus } from './entities/order.entity';
import { Payment } from './entities/payment.entity';
import { OrderItemsService } from './order-items.service';
import { OrdersService } from './orders.service';

const day = 24 * 60 * 60 * 1000;

describe('OrdersService', () => {
  let db: TestDatabase;
  let service: OrdersService;
  let tenants: TenantsService;
  let tenantId: string;
  let customer: Customer;
  let admin: User;
  let site: Service;
  let hosting: Service;
  const invoice = vi.fn(async (_data: InvoiceData) => Buffer.from('pdf'));
  const log = vi.fn(async (_tenantId: string, _entry: { description?: string }) => null);

  beforeAll(async () => {
    vi.stubEnv('DISABLE_ONLINE_GEOCODING', 'true');
    db = await openTestDatabase();
    const auditLog = { log } as unknown as AuditLogService;
    tenants = new TenantsService(db.repository(Tenant), db.repository(Order), auditLog);
    service = new OrdersService(
      db.repository(Order),
      db.repository(Payment),
      db.repository(Customer),
      db.repository(Lead),
      db.repository(Notification),
      db.repository(User),
      new OrderItemsService(db.repository(OrderItem), db.repository(Order), db.repository(Service), db.repository(LeadInterest)),
      new CustomersService(db.repository(Customer), db.repository(Order), new GeoService(db.repository(Tenant))),
      tenants,
      db.domains,
      { invoice } as unknown as PdfService,
      { sendInvoice: vi.fn(async () => ({ simulated: true })) } as unknown as MailService,
      auditLog,
    );
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await db?.close();
  });
  beforeEach(async () => {
    tenantId = (await db.tenant({ country: 'EG' })).id;
    customer = await db.customer(tenantId, { name: 'Nour', phone: '+201000000001' });
    admin = await db.user(tenantId, { role: UserRole.ADMIN });
    site = await db.service(tenantId, { name: 'Site' });
    hosting = await db.service(tenantId, { name: 'Hosting', type: ServiceType.RECURRING, duration_months: 12 });
    log.mockClear();
  });

  const count = (entity: new () => object) =>
    db.repository(entity).count({ where: { tenant_id: tenantId } as never });
  const statuses = async (lead: Lead) =>
    Object.fromEntries(
      (await db.repository(LeadInterest).find({ where: { tenant_id: tenantId, lead_id: lead.id } })).map(
        ({ service_id, status }) => [service_id, status],
      ),
    );
  const twoItems = () => [
    { service_id: site.id, unit_price: 1500 },
    { service_id: hosting.id, unit_price: 100.5, quantity: 2 },
  ];

  it('turns a lead with two services into an order of two items with a correct invoice', async () => {
    const lead = await db.lead(tenantId, customer.id);
    for (const { id } of [site, hosting])
      await db.save(LeadInterest, { tenant_id: tenantId, lead_id: lead.id, service_id: id });
    const order = await service.create(
      tenantId, { lead_id: lead.id, items: twoItems(), paid_amount: 1000, starts_at: '2026-01-31T00:00:00.000Z' }, admin,
    );
    expect(order).toMatchObject({ status: 'new', currency: 'USD', price: 1701, total_amount: 1701, customer_id: customer.id });
    expect(order.items).toMatchObject([
      { name: 'Site', type: 'one_time', unit_price: 1500, quantity: 1, total: 1500, expires_at: null },
      { name: 'Hosting', duration_months: 12, unit_price: 100.5, quantity: 2, total: 201, expires_at: new Date('2027-01-31T00:00:00.000Z') },
    ]);
    expect(order.expires_at).toEqual(new Date('2027-01-31T00:00:00.000Z'));
    expect(order.payments.map(({ amount }) => amount)).toEqual([1000]);
    expect(await statuses(lead)).toEqual({ [site.id]: 'ordered', [hosting.id]: 'ordered' });
    const stored = await db.repository(Lead).findOne({ where: { id: lead.id, tenant_id: tenantId } });
    expect(stored!.stage).toBe(LeadStage.CONVERTED);

    await service.getInvoicePdf(tenantId, order.id, admin);
    expect(invoice.mock.lastCall![0]).toMatchObject({
      number: order.order_number, currency: 'USD', subtotal: 1701, total: 1701, paid: 1000, cancelled: false,
      items: [{ name: 'Site', total: 1500 }, { name: 'Hosting', quantity: 2, total: 201 }],
      customer: { name: 'Nour', phone: '+201000000001' },
    });
  });

  it('keeps the names and prices of old orders when services change, and refuses to delete them', async () => {
    const { id } = await service.create(tenantId, { customer_id: customer.id, items: twoItems() }, admin);
    await db.domains.updateService(tenantId, site.domain_id, site.id, { name: 'New site', default_price: 9 }, admin.id);
    await db.domains.updateService(tenantId, site.domain_id, site.id, { is_active: false }, admin.id);
    const before = await service.findOne(tenantId, id);
    expect(before.items[0]).toMatchObject({ name: 'Site', unit_price: 1500 });

    // An edit keeps the item, although its service is stopped; a new order cannot have it.
    const items = [{ id: before.items[0].id, service_id: site.id, unit_price: 1400 }];
    const after = await service.update(tenantId, id, { items }, admin);
    expect(after.items).toMatchObject([{ id: before.items[0].id, name: 'Site', unit_price: 1400 }]);
    expect(after).toMatchObject({ total_amount: 1400, expires_at: null });
    await expect(service.create(tenantId, { customer_id: customer.id, items: twoItems() }, admin)).rejects.toThrow('متوقفة');
    await expect(db.domains.removeService(tenantId, site.domain_id, site.id, admin.id)).rejects.toThrow('إيقافها');
  });

  it('creates nothing when a part of the order cannot be stored', async () => {
    const lead = await db.lead(tenantId, customer.id);
    const dto: CreateOrderDto = { lead_id: lead.id, items: twoItems(), payment_method: 'x'.repeat(101) };
    await expect(service.create(tenantId, dto, admin)).rejects.toThrow('payment_method');
    await expect(service.create(tenantId, { ...dto, payment_method: 'cash', paid_amount: 5000 }, admin)).rejects.toThrow('أكبر');
    const foreign = await db.service(tenantId, { domain_id: (await db.domain(tenantId)).id });
    const mixed = { lead_id: lead.id, items: [...twoItems(), { service_id: foreign.id, unit_price: 1 }] };
    await expect(service.create(tenantId, mixed, admin)).rejects.toThrow('لا تتبع');
    expect([await count(Order), await count(OrderItem), await count(Payment)]).toEqual([0, 0, 0]);
    const stored = await db.repository(Lead).findOne({ where: { id: lead.id, tenant_id: tenantId } });
    expect(stored!.stage).toBe(LeadStage.NEW);
  });

  it('makes a customer from a local phone number, and uses the same one the next time', async () => {
    const input = { name: 'Sara', phone: '0100 765 4321', city: 'القاهرة' };
    const domain_id = site.domain_id;
    const first = await service.create(tenantId, { domain_id, customer: input, items: twoItems() }, admin);
    expect(first.customer).toMatchObject({ name: 'Sara', phone: '+201007654321', country: 'EG', city: 'القاهرة' });
    const again = { name: 'Other', phone: '+201007654321', email: 'sara@example.test' };
    const second = await service.create(tenantId, { domain_id, customer: again, items: twoItems() }, admin);
    expect(second.customer_id).toBe(first.customer_id);
    expect(second.customer).toMatchObject({ name: 'Sara', email: 'sara@example.test' });
  });

  it('returns the services of a cancelled or deleted order to the lead, unless another order has them', async () => {
    const lead = await db.lead(tenantId, customer.id);
    const both = await service.create(tenantId, { lead_id: lead.id, items: twoItems() }, admin);
    const one = await service.create(tenantId, { lead_id: lead.id, items: [{ service_id: site.id, unit_price: 5 }] }, admin);
    const { closed_by_user_id } = await service.update(tenantId, both.id, { status: OrderStatus.CANCELLED }, admin);
    expect(closed_by_user_id).toBe(admin.id);
    expect(log.mock.lastCall![1].description).toContain("'جديد' إلى 'ملغي'");
    expect(await statuses(lead)).toEqual({ [site.id]: InterestStatus.ORDERED, [hosting.id]: InterestStatus.INTERESTED });
    await service.remove(tenantId, one.id, admin);
    expect(await statuses(lead)).toEqual({ [site.id]: InterestStatus.INTERESTED, [hosting.id]: InterestStatus.INTERESTED });
    await service.update(tenantId, both.id, { status: OrderStatus.IN_PROGRESS }, admin);
    expect(await statuses(lead)).toEqual({ [site.id]: InterestStatus.ORDERED, [hosting.id]: InterestStatus.ORDERED });
  });

  it('shows each role the orders it may see, and searches by customer', async () => {
    const supervisor = await db.user(tenantId, { role: UserRole.SALES_SUPERVISOR });
    const member = await db.user(tenantId, { supervisor_id: supervisor.id });
    const stranger = await db.user(tenantId);
    const second = await db.customer(tenantId, { name: 'Rami' });
    const assigned = await db.order(tenantId, customer.id, { assigned_to: member.id, order_number: 'A' });
    await db.order(tenantId, second.id, { fetched_by_user_id: member.id, order_number: 'B' });
    await db.order(tenantId, second.id, { order_number: 'C', status: OrderStatus.CANCELLED });
    const numbers = async (user: User, filter = {}) =>
      (await service.search(tenantId, filter, user)).map((order) => order.order_number).sort();

    expect(await numbers(admin)).toEqual(['A', 'B', 'C']);
    expect(await numbers(supervisor)).toEqual(['A', 'B']);
    expect(await numbers(member)).toEqual(['A', 'B']);
    expect(await numbers(stranger)).toEqual([]);
    expect(await numbers(admin, { query: 'rami' })).toEqual(['B', 'C']);
    expect(await numbers(member, { query: 'rami' })).toEqual(['B']);
    expect(await numbers(admin, { query: '0000001' })).toEqual(['A']);
    expect(await numbers(admin, { status: OrderStatus.CANCELLED })).toEqual(['C']);
    await expect(service.findOne(tenantId, assigned.id, stranger)).rejects.toThrow(ForbiddenException);
    await expect(service.findOne((await db.tenant()).id, assigned.id)).rejects.toThrow(NotFoundException);
  });

  it('gives work only to those the user may give it to', async () => {
    const supervisor = await db.user(tenantId, { role: UserRole.SALES_SUPERVISOR });
    const member = await db.user(tenantId, { supervisor_id: supervisor.id });
    const stranger = await db.user(tenantId);
    const sale = { customer_id: customer.id, items: twoItems() };
    expect((await service.create(tenantId, { ...sale, assigned_to: stranger.id }, member)).assigned_to).toBe(member.id);
    await expect(service.create(tenantId, { ...sale, assigned_to: stranger.id }, supervisor)).rejects.toThrow('فريقك');
    const { id } = await service.create(tenantId, { ...sale, assigned_to: member.id }, supervisor);
    await expect(service.update(tenantId, id, { assigned_to: stranger.id }, member)).rejects.toThrow(ForbiddenException);
    await expect(service.update(tenantId, id, { assigned_to: stranger.id }, supervisor)).rejects.toThrow(ForbiddenException);
    expect((await service.update(tenantId, id, { assigned_to: supervisor.id }, supervisor)).assigned_to).toBe(supervisor.id);
  });

  it('saves an edit with its items and customer as a whole, or not at all, and leaves payments alone', async () => {
    const created = await service.create(tenantId, { customer_id: customer.id, items: twoItems() }, admin);
    const edit = {
      customer: { name: 'Nour Ali', phone: customer.phone },
      extra_items: [{ title: 'خصم', amount: -100 }],
      items: [{ id: created.items[1].id, service_id: hosting.id, unit_price: 200, quantity: 1 }, { service_id: site.id, unit_price: 50 }],
    };
    const order = await service.update(tenantId, created.id, edit, admin);
    expect(order).toMatchObject({ price: 250, extra_amount: -100, total_amount: 150 });
    expect(order.customer.name).toBe('Nour Ali');
    expect(order.items.map(({ name }) => name)).toEqual(['Hosting', 'Site']);
    expect(order.items[0].expires_at).toEqual(created.items[1].expires_at);
    expect(order.payments.map(({ amount }) => amount)).toEqual([1701]);
    expect(JSON.stringify(log.mock.lastCall)).not.toContain('Nour Ali');

    const failing = { ...edit, customer: { ...edit.customer, name: 'Lost' }, extra_items: [], payment_method: 'x'.repeat(101) };
    await expect(service.update(tenantId, created.id, failing, admin)).rejects.toThrow();
    await expect(service.update(tenantId, created.id, { extra_items: [{ title: 'خصم', amount: -999 }] }, admin)).rejects.toThrow('صفر');
    const after = await service.findOne(tenantId, created.id);
    expect(after.customer.name).toBe('Nour Ali');
    expect(after).toMatchObject({ total_amount: 150 });

    const moved = await service.update(tenantId, created.id, { starts_at: '2027-03-01T00:00:00.000Z' }, admin);
    expect(moved.expires_at).toEqual(new Date('2028-03-01T00:00:00.000Z'));
  });

  it('adds fees and payments', async () => {
    const { id } = await service.create(tenantId, { customer_id: customer.id, items: twoItems(), paid_amount: 0 }, admin);
    const { extra_items, total_amount } = await service.addExtraItem(tenantId, id, { title: 'شحن', amount: 10 }, admin);
    expect(total_amount).toBe(1711);
    const payment = await service.addPayment(tenantId, id, { amount: 99.999, payment_method: 'cash' }, admin);
    expect(payment).toMatchObject({ order_id: id, amount: 100, status: 'paid' });
    expect((await service.removeExtraItem(tenantId, id, extra_items[0].id, admin)).total_amount).toBe(1701);
    expect((await service.findOne(tenantId, id)).payments).toHaveLength(1);
  });

  it('deletes an order with its items, payments and notifications', async () => {
    const { id } = await service.create(tenantId, { customer_id: customer.id, items: twoItems() }, admin);
    const notification = { tenant_id: tenantId, user_id: admin.id, title: 'T', reference_type: 'order' };
    await db.save(Notification, { ...notification, reference_id: id });
    await db.save(Notification, { ...notification, reference_id: 'another' });
    await service.remove(tenantId, id, admin);
    expect([await count(Order), await count(OrderItem), await count(Payment), await count(Notification)]).toEqual([0, 0, 0, 1]);
    expect(await count(Customer)).toBe(1);
  });

  it('reminds of recurring services that end soon, once, until they are renewed', async () => {
    const rep = await db.user(tenantId);
    const order = async (days: number, values: Partial<Order> = {}) => {
      const expires_at = new Date(Date.now() + days * day);
      const stored = await db.order(tenantId, customer.id, { assigned_to: rep.id, order_number: String(days), expires_at, ...values });
      await db.item(stored, hosting, { expires_at });
      return stored;
    };
    await order(-1);
    const soon = await order(5);
    await order(90);
    await order(6, { status: OrderStatus.CANCELLED });
    await db.order(tenantId, customer.id);
    await service.checkAndSyncExpiryReminders(tenantId);
    await service.checkAndSyncExpiryReminders(tenantId);
    const notifications = () => db.repository(Notification).find({ where: { tenant_id: tenantId } });
    expect((await notifications()).map((item) => item.user_id).sort()).toEqual([admin.id, rep.id].sort());
    expect((await notifications())[0].description).toContain('Hosting');

    const numbers = async (renewal: RenewalFilter) =>
      (await service.search(tenantId, { renewal }, admin)).map(({ order_number }) => order_number);
    expect(await numbers(RenewalFilter.EXPIRING)).toEqual(['5']);
    expect(await numbers(RenewalFilter.EXPIRED)).toEqual(['-1']);

    const renewal = { renewal_of: soon.id, items: [{ service_id: hosting.id, unit_price: 10 }] };
    const renewed = await service.create(tenantId, renewal, admin);
    expect(renewed.customer_id).toBe(customer.id);
    expect(await numbers(RenewalFilter.EXPIRING)).toEqual([]);
    await expect(service.create(tenantId, renewal, admin)).rejects.toThrow('من قبل');
    await service.update(tenantId, renewed.id, { status: OrderStatus.CANCELLED }, admin);
    expect(await numbers(RenewalFilter.EXPIRING)).toEqual(['5']);
  });

  it('imports earlier orders from Excel with their services and prices', async () => {
    const template = await service.generateHistoricalExcelTemplate(tenantId);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template as never);
    const sheet = workbook.worksheets[0];
    sheet.addRow(['Two', '01001112222', 'طنطا', 'مصر', 'Site، hosting', '1200؛ 300', '500', 'نقدي', '2025-03-01', '2025-09-01']);
    sheet.addRow(['Default price', '+966501112222', '', '', 'Site', '', '', '', '2025-04-01']);
    sheet.addRow(['Unknown service', '+966501113333', '', '', 'Radio', '5']);
    sheet.addRow(['Prices', '+966501114444', '', '', 'Site, Hosting', '5']);
    sheet.spliceRows(2, 1); // the example
    const file = Buffer.from(await workbook.xlsx.writeBuffer());
    const result = await service.bulkImportHistorical(tenantId, admin, file, site.domain_id);
    expect([result.totalProcessed, result.importedCount, result.failedCount]).toEqual([4, 2, 2]);
    expect(result.errors[0]).toContain('الصف 4');
    const orders = await service.search(tenantId, {}, admin);
    const two = orders.find(({ customer }) => customer.name === 'Two')!;
    expect(two).toMatchObject({ total_amount: 1500, status: 'completed', is_historical: true, expires_at: new Date('2025-09-01') });
    expect(two.customer).toMatchObject({ phone: '+201001112222', country: 'EG' });
    expect(two.payments.map(({ amount }) => amount)).toEqual([500]);
    expect(orders.find(({ customer }) => customer.country === 'SA')).toMatchObject({ total_amount: 100, expires_at: null });
  });

  it('keeps the currency of the company once there are orders', async () => {
    await tenants.update(tenantId, { currency: 'EGP' }, admin.id);
    expect((await service.create(tenantId, { customer_id: customer.id, items: twoItems() }, admin)).currency).toBe('EGP');
    await expect(tenants.update(tenantId, { currency: 'SAR' }, admin.id)).rejects.toThrow('العملة');
    await tenants.update(tenantId, { currency: 'EGP', invoice_name: 'Hala LLC' }, admin.id);
  });
});
