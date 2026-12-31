import * as ExcelJS from 'exceljs';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { runAsTenant } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { Domain } from '../domains/entities/domain.entity';
import { Service } from '../domains/entities/service.entity';
import { InterestStatus, LeadInterest } from '../leads/entities/lead-interest.entity';
import { ContactOutcome, LeadNote } from '../leads/entities/lead-note.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { PerformanceService } from '../performance/performance.service';
import type { SessionUser } from '../session/session.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import type { TenantsService } from '../tenants/tenants.service';
import { User, UserRole } from '../users/entities/user.entity';
import { ReportMetric, ServiceReportFilterDto } from './dto/service-report.dto';
import { ServiceFigures, ServiceReportsService } from './service-reports.service';

const day = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * day);
const lastWeek = { startDate: ago(7).toISOString() };

describe('service reports', () => {
  let db: TestDatabase;
  let reports: ServiceReportsService;
  let company: Tenant;
  let [visas, software]: Domain[] = [];
  let [tourist, study, site, stopped]: Service[] = [];
  let [admin, supervisor, rep, other]: User[] = [];
  const logged = vi.fn(async () => null);

  /** Runs as this user would: with the domains given to them. */
  const as = <T>(user: User, domains: Domain[] | null, run: (user: SessionUser) => Promise<T>): Promise<T> => {
    const grants = domains && domains.map(({ id }) => ({ domainId: id, accountIds: null }));
    return runAsTenant(company.id, () => run({ ...user, userId: user.id, tenantId: company.id, grants } as SessionUser), grants);
  };
  const report = (user: User, domains: Domain[] | null, filter: ServiceReportFilterDto = {}) =>
    as(user, domains, (session) => reports.report(company.id, filter, session));

  beforeAll(async () => {
    db = await openTestDatabase();
    const tenants = { findOne: async () => ({ currency: 'USD' }) } as unknown as TenantsService;
    reports = new ServiceReportsService(
      db.repository(Lead), db.repository(Order), db.repository(Service), db.repository(User), tenants,
      { log: logged } as unknown as AuditLogService,
    );
    company = await db.tenant();
    const id = company.id;
    [visas, software] = [await db.domain(id, { name: 'Visas' }), await db.domain(id, { name: 'Software' })];
    const service = (domain: Domain, name: string, is_active = true) => db.service(id, { domain_id: domain.id, name, is_active });
    [tourist, study] = [await service(visas, 'Tourist'), await service(visas, 'Study')];
    [site, stopped] = [await service(software, 'Site'), await service(software, 'Stopped', false)];
    admin = await db.user(id, { role: UserRole.ADMIN });
    supervisor = await db.user(id, { role: UserRole.SALES_SUPERVISOR }, false);
    rep = await db.user(id, { supervisor_id: supervisor.id }, false);
    other = await db.user(id, {}, false);

    const lead = async (
      assigned: User | null, domain: Domain, stage: LeadStage, source: string | null,
      interests: [Service, InterestStatus?, Date?][] = [], contacted?: Date,
    ) => {
      const customer = await db.customer(id, { domain_ids: [domain.id] });
      const saved = await db.lead(id, customer.id, { domain_id: domain.id, assigned_to: assigned?.id ?? null, stage, source });
      for (const [{ id: service_id }, status = InterestStatus.INTERESTED, created_at = new Date()] of interests)
        await db.save(LeadInterest, { tenant_id: id, lead_id: saved.id, service_id, status, created_at });
      if (contacted)
        await db.save(LeadNote, { tenant_id: id, lead_id: saved.id, content: 'x', outcome: ContactOutcome.NO_ANSWER, created_at: contacted });
      return saved;
    };
    const order = async (
      assigned: User, domain: Domain, lead: Lead | null, items: [Service, number][], values: Partial<Order> = {},
    ) => {
      const customer_id = lead?.customer_id ?? (await db.customer(id, { domain_ids: [domain.id] })).id;
      const saved = await db.order(id, customer_id, {
        domain_id: domain.id, assigned_to: assigned.id, lead_id: lead?.id ?? null,
        // A charge that belongs to no service.
        price: items.reduce((sum, [, total]) => sum + total, 25), ...values,
      });
      for (const [position, [sold, total]] of items.entries()) await db.item(saved, sold, { total, position });
    };

    const both = await lead(rep, visas, LeadStage.CONVERTED, 'whatsapp', [
      [tourist, InterestStatus.ORDERED], [study, InterestStatus.INTERESTED],
    ]);
    await lead(rep, visas, LeadStage.CLOSED, null, [[tourist, InterestStatus.NOT_INTERESTED]]);
    await lead(other, visas, LeadStage.INTERESTED, 'facebook', [[study]]);
    await lead(null, visas, LeadStage.NEW, '');
    const early = await lead(supervisor, visas, LeadStage.NEGOTIATION, 'whatsapp', [[study, InterestStatus.INTERESTED, ago(40)]]);
    const web = await lead(other, software, LeadStage.CONVERTED, 'website', [[site, InterestStatus.ORDERED]]);
    // Contacted, but no service chosen. A plain note is not a contact.
    await lead(rep, visas, LeadStage.NEW, 'whatsapp', [], new Date());
    await lead(other, software, LeadStage.CLOSED, 'other', [], ago(40));
    const noted = await lead(rep, visas, LeadStage.NEW, 'whatsapp');
    await db.save(LeadNote, { tenant_id: id, lead_id: noted.id, content: 'plain' });

    await order(rep, visas, both, [[tourist, 100.1], [tourist, 50.2]]);
    await order(rep, visas, both, [[tourist, 10], [study, 20]], { status: OrderStatus.COMPLETED });
    await order(rep, visas, both, [[study, 9000]], { status: OrderStatus.CANCELLED });
    await order(other, software, web, [[site, 300]]);
    await order(supervisor, visas, null, [[tourist, 40]]);
    await order(supervisor, visas, early, [[study, 70]], { is_historical: true, historical_order_date: ago(35) });

    // Must never appear in any figure.
    const foreign = await db.tenant();
    const sold = await db.service(foreign.id);
    const stranger = await db.lead(foreign.id, (await db.customer(foreign.id)).id);
    await db.save(LeadInterest, { tenant_id: foreign.id, lead_id: stranger.id, service_id: sold.id });
    await db.item(await db.order(foreign.id, stranger.customer_id), sold);
  });
  afterAll(() => db?.close());

  const numbers = ({ leads, ordered, conversionRate, orders, sales }: ServiceFigures) => [leads, ordered, conversionRate, orders, sales];

  it('counts leads, conversions, orders and sales of each service, and nobody twice in the total', async () => {
    const { currency, services, total, withoutService } = await report(admin, null);
    expect(currency).toBe('USD');
    expect(Object.fromEntries(services.map((row) => [row.name, numbers(row)]))).toEqual({
      Tourist: [2, 1, 50, 3, 200.3],
      Study: [3, 0, 0, 2, 90],
      Site: [1, 1, 100, 1, 300],
    });
    expect(numbers(total)).toEqual([5, 2, 40, 5, 590.3]);
    expect(services.find(({ name }) => name === 'Study')!.stages).toEqual({
      new: 0, interested: 1, negotiation: 1, converted: 1, closed: 0,
    });
    expect(total.stages).toEqual({ new: 0, interested: 1, negotiation: 1, converted: 2, closed: 1 });
    expect(withoutService).toBe(2);
  });

  it('puts leads, contacts and earlier orders in their own period', async () => {
    const { services, total, withoutService } = await report(admin, null, lastWeek);
    expect(numbers(services.find(({ name }) => name === 'Study')!)).toEqual([2, 0, 0, 1, 20]);
    expect(numbers(total)).toEqual([4, 2, 50, 4, 520.3]);
    expect(withoutService).toBe(1);
    const before = await report(admin, null, { endDate: ago(30).toISOString() });
    expect(numbers(before.total)).toEqual([1, 0, 0, 1, 70]);
    // The team report uses the same sales, with the extra charge of each order.
    const performance = new PerformanceService(db.repository(Order), db.repository(Lead), db.repository(User), db.repository(Tenant));
    const team = await as(admin, null, (user) => performance.getLeaderboard(company.id, { endDate: ago(30).toISOString() }, user));
    expect(team.map(({ userId, revenue }) => [userId, revenue])).toEqual([[supervisor.id, 95]]);
  });

  it('filters by source, employee and service', async () => {
    expect(numbers((await report(admin, null, { source: 'whatsapp' })).total)).toEqual([2, 1, 50, 3, 250.3]);
    expect(numbers((await report(admin, null, { source: 'other' })).total)).toEqual([1, 0, 0, 0, 0]);
    expect(numbers((await report(admin, null, { user_id: other.id })).total)).toEqual([2, 1, 50, 1, 300]);
    const one = await report(admin, null, { service_id: stopped.id });
    expect([one.services.map(({ name }) => name), one.withoutService]).toEqual([['Stopped'], null]);
  });

  it('shows each user the figures of their own reach only', async () => {
    const own = await report(rep, [visas]);
    expect(own.services.map(({ name }) => name).toSorted()).toEqual(['Study', 'Tourist']);
    expect([numbers(own.total), own.withoutService]).toEqual([[2, 1, 50, 2, 180.3], 1]);
    expect(numbers((await report(supervisor, [visas])).total)).toEqual([3, 1, 33.3, 4, 290.3]);
    // Asking for somebody else, or for a service of another domain, opens nothing.
    expect(numbers((await report(rep, [visas], { user_id: other.id })).total)).toEqual([0, 0, 0, 0, 0]);
    await expect(report(rep, [visas], { service_id: site.id })).rejects.toThrow('الخدمة غير موجودة');
    expect(await report(rep, [])).toMatchObject({ services: [], withoutService: 0 });
    // Leaving a domain takes its figures away, also from who still owns the records.
    expect(numbers((await report(other, [visas])).total)).toEqual([1, 0, 0, 0, 0]);
  });

  it('offers only filters that the user may use', async () => {
    const all = await as(admin, null, (user) => reports.options(company.id, user));
    expect(all.sources.map(({ value }) => value).toSorted()).toEqual(['facebook', 'other', 'website', 'whatsapp']);
    expect(all.employees).toHaveLength(4);
    const team = await as(supervisor, [visas], (user) => reports.options(company.id, user));
    expect(team.employees.map(({ id }) => id).toSorted()).toEqual([supervisor.id, rep.id].toSorted());
    const own = await as(rep, [visas], (user) => reports.options(company.id, user));
    expect([own.employees, own.services.length]).toEqual([[], 2]);
    expect(own.sources.map(({ value }) => value).toSorted()).toEqual(['other', 'whatsapp']);
  });

  it('gives the same numbers in the report, the lists behind them and the Excel file', async () => {
    const filters: ServiceReportFilterDto[] = [{}, lastWeek, { source: 'whatsapp' }, { source: 'other' }, { user_id: rep.id }];
    const users: [User, Domain[] | null][] = [[admin, null], [admin, [software]], [supervisor, [visas]], [rep, [visas]]];
    for (const [user, domains] of users)
      // Everyone goes through the same filters, so the administrator alone tries all of them.
      for (const filter of domains ? filters.slice(0, 2) : filters)
        await as(user, domains, async (session) => {
          const { services, total, withoutService } = await reports.report(company.id, filter, session);
          const listed = async (metric: ReportMetric, service_id?: string, stage?: LeadStage) => {
            // Two at a time, so that the pages are tested as well.
            const page = (number: number) =>
              reports.list(company.id, { ...filter, metric, service_id, stage, page: number, pageSize: 2 }, session);
            const first = await page(1);
            const rest = await Promise.all(Array.from({ length: Math.max(0, first.meta.totalPages - 1) }, (_, i) => page(i + 2)));
            const records = [first, ...rest].flatMap(({ data }) => data);
            expect(new Set(records.map(({ id }) => id)).size).toBe(first.meta.total);
            return records;
          };
          for (const [figures, id] of [...services.map((row) => [row, row.id] as const), [total, undefined] as const]) {
            expect(await listed(ReportMetric.LEADS, id)).toHaveLength(figures.leads);
            expect(await listed(ReportMetric.ORDERED, id)).toHaveLength(figures.ordered);
            for (const stage of Object.values(LeadStage))
              expect(await listed(ReportMetric.LEADS, id, stage)).toHaveLength(figures.stages[stage]);
            const orders = await listed(ReportMetric.ORDERS, id);
            expect(orders).toHaveLength(figures.orders);
            expect(orders.reduce((sum, { amount }) => sum + amount!, 0)).toBeCloseTo(figures.sales, 2);
          }
          expect(await listed(ReportMetric.WITHOUT_SERVICE)).toHaveLength(withoutService!);

          const book = new ExcelJS.Workbook();
          await book.xlsx.load((await reports.workbook(company.id, filter, session)) as unknown as ArrayBuffer);
          const rows = (sheet: string) => {
            const all: unknown[][] = [];
            book.getWorksheet(sheet)!.eachRow((row, number) => {
              if (number > 1) all.push((row.values as unknown[]).slice(1));
            });
            return all;
          };
          const [summary, leads, orders] = [rows('الملخص'), rows('العملاء المحتملون'), rows('الطلبات')];
          for (const row of services) {
            expect(summary.find(([name]) => name === row.name)).toEqual([
              row.name, row.domain_name, row.leads, ...Object.values(LeadStage).map((stage) => row.stages[stage]),
              row.ordered, row.conversionRate / 100, row.orders, row.sales,
            ]);
            expect(leads.filter((cells) => cells[3] === row.name)).toHaveLength(row.leads);
            expect(leads.filter((cells) => cells[3] === row.name && cells[4] === 'طلب')).toHaveLength(row.ordered);
            const sold = orders.filter((cells) => cells[4] === row.name);
            expect(new Set(sold.map(([number]) => number)).size).toBe(row.orders);
            expect(sold.reduce((sum, cells) => sum + (cells[6] as number), 0)).toBeCloseTo(row.sales, 2);
          }
          expect(new Set(leads.map(([, phone]) => phone)).size).toBe(total.leads);
          expect(rows('بدون خدمة')).toHaveLength(withoutService!);
        });
  }, 60_000);

  it('exports the list behind one number by itself, and records it', async () => {
    logged.mockClear();
    const buffer = await as(admin, null, (user) =>
      reports.workbook(company.id, { metric: ReportMetric.ORDERED, service_id: tourist.id }, user));
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(book.worksheets.map(({ name, rowCount }) => [name, rowCount])).toEqual([['من طلبوا الخدمة', 2]]);
    expect(logged).toHaveBeenCalledExactlyOnceWith(company.id, expect.objectContaining({ action: 'EXPORT', user_id: admin.id }));
  });

  it('refuses a stage for anything but leads, and a service for those without one', async () => {
    const list = (query: object) =>
      as(admin, null, (user) => reports.list(company.id, { page: 1, pageSize: 10, metric: ReportMetric.ORDERS, ...query }, user));
    await expect(list({ stage: LeadStage.NEW })).rejects.toThrow('المرحلة');
    await expect(list({ metric: ReportMetric.WITHOUT_SERVICE, service_id: study.id })).rejects.toThrow('لا تخص خدمة');
  });
});
