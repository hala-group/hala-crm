import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { DashboardService } from '../dashboard/dashboard.service';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { TenantsService } from '../tenants/tenants.service';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { computeWilsonScore, PerformanceService } from './performance.service';

const day = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * day);

describe('performance and dashboard figures', () => {
  let db: TestDatabase;
  let service: PerformanceService;
  let dashboard: DashboardService;
  let company: Tenant;
  let supervisor: User;
  let solid: User;
  let small: User;

  beforeAll(async () => {
    db = await openTestDatabase();
    const [orders, leads] = [db.repository(Order), db.repository(Lead)];
    service = new PerformanceService(orders, leads, db.repository(User), db.repository(Tenant));
    const tenants = { findOne: async () => ({ renewal_reminder_days: 30 }) } as unknown as TenantsService;
    dashboard = new DashboardService(orders, leads, service, tenants);

    company = await db.tenant();
    supervisor = await db.user(company.id, { role: UserRole.SALES_SUPERVISOR });
    solid = await db.user(company.id, { name: 'Solid', supervisor_id: supervisor.id, created_at: ago(35) });
    small = await db.user(company.id, { name: 'Small' });
    const test = await db.user(company.id, { is_test_account: true });

    const customers = [await db.customer(company.id), await db.customer(company.id, { name: 'Second' })];
    const lead = (assigned_to: string | null, source: string | null, stage: LeadStage, created_at = new Date()) =>
      db.lead(company.id, customers[0].id, { assigned_to, source, stage, created_at });
    let won!: Lead;
    for (let i = 0; i < 6; i++)
      won = await lead(solid.id, 'whatsapp', i < 4 ? LeadStage.CONVERTED : LeadStage.NEW);
    const converted = (await leads.findOne({ where: { tenant_id: company.id, stage: LeadStage.CONVERTED } }))!;
    await lead(solid.id, 'cold_call', LeadStage.INTERESTED);
    await lead(small.id, null, LeadStage.CONVERTED);
    await lead(test.id, '', LeadStage.CLOSED);
    await lead(solid.id, 'whatsapp', LeadStage.NEW, ago(10));

    const order = (assigned_to: string, price: number, customer = 0, values: Partial<Order> = {}) =>
      db.order(company.id, customers[customer].id, { assigned_to, price, ...values });
    const [site, hosting] = [await db.service(company.id, { name: 'Site' }), await db.service(company.id, { name: 'Hosting' })];
    const both = await order(solid.id, 100.1, 0, { lead_id: converted.id });
    await db.item(both, site, { unit_price: 60, total: 60 });
    await db.item(both, hosting, { unit_price: 20.05, quantity: 2, total: 40.1 });
    await db.item(await order(solid.id, 200.2, 1, { lead_id: won.id }), site);
    await order(small.id, 50, 1, { expires_at: ago(-5), status: OrderStatus.COMPLETED });
    await order(test.id, 1, 0, { expires_at: ago(-2) });
    // Neither a sale nor something to renew.
    await db.item(await order(solid.id, 7000, 0, { status: OrderStatus.CANCELLED, expires_at: ago(-2) }), site);

    // Must never appear in any figure.
    const foreign = await db.tenant();
    const foreignUser = await db.user(foreign.id);
    const foreignCustomer = await db.customer(foreign.id);
    await db.order(foreign.id, foreignCustomer.id, { assigned_to: foreignUser.id, price: 9999 });
    await db.lead(foreign.id, foreignCustomer.id, { assigned_to: foreignUser.id, stage: LeadStage.CONVERTED });
  });
  afterAll(() => db?.close());

  it('adds up orders and leads of one company', async () => {
    const kpis = await service.getKpis(company.id, {});
    expect(kpis).toMatchObject({
      totalRevenue: 351.3,
      totalOrders: 4,
      uniqueCustomers: 2,
      totalLeads: 10,
      leadsConverted: 5,
      conversionRate: 50,
    });
    expect(kpis.weeklyTrends).toHaveLength(4);
    expect(kpis.weeklyTrends[3]).toMatchObject({ value: 55.6, secondaryValue: 4 });
    expect(kpis.weeklyTrends[2]).toMatchObject({ value: 0, secondaryValue: 0 });
  });

  it('splits leads and revenue by source, counting leads without one together', async () => {
    const { companyLeadSources, serviceSales, channelTrendPoints, currency } = await service.getKpis(company.id, {});
    const bySource = Object.fromEntries(companyLeadSources.map((row) => [row.sourceType, row]));
    expect(Object.keys(bySource).sort()).toEqual(['cold_call', 'other', 'whatsapp']);
    expect(bySource.whatsapp).toMatchObject({ leadsReceived: 7, leadsConverted: 4, totalRevenue: 300.3 });
    expect(bySource.other).toMatchObject({ leadsReceived: 2, leadsConverted: 1, totalRevenue: 0 });
    expect(currency).toBe('USD');
    expect(serviceSales.map(({ name, count, quantity, revenue, percentage }) => [name, count, quantity, revenue, percentage])).toEqual([
      ['Site', 2, 2, 260.2, 87],
      ['Hosting', 1, 2, 40.1, 13],
    ]);
    expect(channelTrendPoints).toHaveLength(6);
    expect(channelTrendPoints[5].value).toBeGreaterThan(0);
    expect(channelTrendPoints[5].secondaryValue).toBe(0);
  });

  it('limits the figures to an employee, a period and the team of a supervisor', async () => {
    expect((await service.getKpis(company.id, { user_id: small.id })).totalRevenue).toBe(50);
    const period = { startDate: ago(12).toISOString(), endDate: ago(6).toISOString() };
    expect(await service.getKpis(company.id, period)).toMatchObject({ totalOrders: 0, totalLeads: 1 });
    const recent = { startDate: ago(5).toISOString(), endDate: ago(-1).toISOString() };
    expect((await service.getKpis(company.id, recent)).previousPeriod).toMatchObject({ conversionRate: 0 });
    expect(await service.getKpis(company.id, {}, supervisor)).toMatchObject({ totalOrders: 2, totalLeads: 8 });
    expect((await service.getLeaderboard(company.id, {}, supervisor)).map((row) => row.userName)).toEqual(['Solid']);
  });

  it('ranks employees by a score that is fair to small samples', async () => {
    const rows = await service.getLeaderboard(company.id, {});
    expect(rows.map((row) => row.userName)).toEqual(['Solid', 'Small']);
    expect(rows[0]).toMatchObject({
      revenue: 300.3,
      ordersCount: 2,
      uniqueCustomers: 2,
      leadsAssigned: 8,
      leadsConverted: 4,
      conversionRate: 50,
      dominantSource: 'واتساب المباشر',
      dominantSourcePercentage: 88,
      isSmallSample: false,
    });
    expect(rows[0].tenureDays).toBeGreaterThanOrEqual(34);
    expect(rows[0].sourcesBreakdown).toHaveLength(2);
    expect(rows[0].sourcesBreakdown[0]).toMatchObject({ sourceType: 'whatsapp', revenue: 300.3 });
    expect(rows[0].trendWeekly.at(-1)).toMatchObject({ orders: 2 });
    expect(rows[0].trendMonthly).toHaveLength(6);
    expect(rows[1]).toMatchObject({ conversionRate: 100, isSmallSample: true });
    expect(computeWilsonScore(10, 20)).toBeGreaterThan(computeWilsonScore(1, 1));
  });

  it('fills the dashboard', async () => {
    const summary = await dashboard.getSummary(company.id, {});
    expect(summary.kpis).toMatchObject({ totalRevenue: 351.3, expiringOrders: 2, openOrders: 3 });
    expect(summary.funnel).toEqual({
      new: 3, contacted: 0, interested: 1, negotiation: 0, converted: 5, closed: 1,
    });
    expect(summary.recentActivity).toHaveLength(5);
    expect(summary.recentActivity[0].customer.name).toBeDefined();
    const renewals = summary.followups.filter((item) => item.category === 'renewal');
    expect(renewals).toHaveLength(2);
    expect(renewals[1].name).toBe('Second');
    expect(summary.followups.filter((item) => item.category === 'lead')).toHaveLength(4);
    const own = await dashboard.getSummary(company.id, { user_id: small.id });
    expect(own.kpis).toMatchObject({ expiringOrders: 1, openOrders: 0 });
  });
});
