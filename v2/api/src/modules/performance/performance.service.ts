import { Injectable } from '@nestjs/common';
import { In, InjectRepository, Not, Repository, Where } from '../../database';
import { Order } from '../orders/entities/order.entity';
import { Period, soldAt, soldIn, within } from '../orders/sold-orders';
import { Lead } from '../leads/entities/lead.entity';
import { Tenant } from '../tenants/entities/tenant.entity';
import { User } from '../users/entities/user.entity';
import { PerformanceFilterDto } from './dto/performance-filter.dto';

/**
 * Wilson score lower bound (z = 1.96, 95% confidence).
 * Ranks reps fairly when sample sizes differ (e.g., 10/20 ranks above 1/1).
 */
export function computeWilsonScore(converted: number, total: number, z = 1.96): number {
  if (total <= 0 || converted <= 0) return 0;
  const p = Math.max(0, Math.min(1, converted / total));
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const rad = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  const lower = Math.max(0, (center - rad) / denom);
  return Math.round(lower * 1000) / 10;
}

export function computePercentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export function resolveLeadSourceMeta(rawSource: string | null | undefined): {
  sourceKey: string;
  label: string;
  icon: string;
  isOutboundColdCall: boolean;
} {
  const source = (rawSource || 'other').trim() || 'other';
  const low = source.toLowerCase();

  if (low.includes('whatsapp')) {
    return { sourceKey: source, label: 'واتساب المباشر', icon: 'chat', isOutboundColdCall: false };
  }
  if (low.includes('referral')) {
    return { sourceKey: source, label: 'إحالات العملاء', icon: 'share', isOutboundColdCall: false };
  }
  if (low.includes('facebook') || low.includes('social')) {
    return { sourceKey: source, label: 'السوشيال ميديا', icon: 'campaign', isOutboundColdCall: false };
  }
  if (low.includes('website') || low === 'web') {
    return { sourceKey: source, label: 'الموقع الإلكتروني', icon: 'language', isOutboundColdCall: false };
  }
  if (low.includes('cold') || low.includes('call')) {
    return { sourceKey: source, label: 'الاتصال البارد', icon: 'phone_in_talk', isOutboundColdCall: true };
  }
  if (low === 'direct') {
    return { sourceKey: source, label: 'مباشر', icon: 'person', isOutboundColdCall: false };
  }
  if (low === 'other') {
    return { sourceKey: 'other', label: 'مصادر أخرى', icon: 'language', isOutboundColdCall: false };
  }
  return { sourceKey: source, label: source, icon: 'language', isOutboundColdCall: false };
}

function formatTenureLabel(createdAt?: Date | string | null): { tenureDays: number; tenureLabel: string } {
  if (!createdAt) return { tenureDays: 0, tenureLabel: 'حديث الانضمام' };
  const ms = new Date(createdAt).getTime();
  if (!Number.isFinite(ms)) return { tenureDays: 0, tenureLabel: 'حديث الانضمام' };
  const days = Math.max(0, Math.floor((Date.now() - ms) / (1000 * 60 * 60 * 24)));
  if (days < 30) return { tenureDays: days, tenureLabel: `${days} يوم` };
  if (days < 365) return { tenureDays: days, tenureLabel: `${Math.floor(days / 30)} شهر` };
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return { tenureDays: days, tenureLabel: `${years} سنة` };
}

/** Counts the converted leads of a group. */
const converted = { $sum: { $cond: [{ $eq: ['$stage', 'converted'] }, 1, 0] } };
/** The source of a lead; leads without one are counted together. */
const sourceOf = (path: string) => ({
  $cond: [{ $eq: [{ $ifNull: [path, ''] }, ''] }, 'other', path],
});
const amountIn = (currency: string, value: number) => `${value.toLocaleString('en-US')} ${currency}`;
/** Takes away the rounding errors of adding fractions. */
const money = (value: number) => Math.round(value * 100) / 100;

interface Selection extends Period {
  teamUserIds?: string[];
  userId?: string;
}

/** The company and the employees of orders and leads. */
const ownedBy = (tenantId: string, { teamUserIds, userId }: Selection) => ({
  tenant_id: tenantId,
  assigned_to: [...(teamUserIds?.length ? [In(teamUserIds)] : []), ...(userId ? [In([userId])] : [])],
});

/** Leads of a period. */
const selected = (tenantId: string, selection: Selection) => ({
  ...ownedBy(tenantId, selection),
  created_at: within(selection),
});

/** Orders that count as sales. */
const sales = (tenantId: string, selection: Selection) => ({
  ...ownedBy(tenantId, selection),
  ...soldIn(selection),
});

@Injectable()
export class PerformanceService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Tenant)
    private readonly tenantRepository: Repository<Tenant>,
  ) {}

  private async currencyOf(id: string): Promise<string> {
    return (await this.tenantRepository.findOne({ where: { id } }))?.currency ?? '';
  }

  private async getSupervisedTeamUserIds(tenantId: string, supervisorId: string): Promise<string[]> {
    const team = await this.userRepository.find({
      where: { tenant_id: tenantId, supervisor_id: supervisorId },
      select: { id: true },
    });
    return [supervisorId, ...team.map((m) => m.id)];
  }

  private async computePeriodSummary(
    tenantId: string,
    startDate: string | undefined,
    endDate: string | undefined,
    teamUserIds: string[],
    userId?: string,
  ) {
    const chosen = { teamUserIds, userId, from: startDate, to: endDate };
    const where = selected(tenantId, chosen);

    const [[orders], [leads]] = await Promise.all([
      this.orderRepository.aggregate<{ revenue: number; count: number; customers: string[] }>(sales(tenantId, chosen), [
        {
          $group: {
            _id: null,
            revenue: { $sum: '$total_amount' },
            count: { $sum: 1 },
            customers: { $addToSet: '$customer_id' },
          },
        },
      ]),
      this.leadRepository.aggregate<{ count: number; converted: number }>(where, [
        { $group: { _id: null, count: { $sum: 1 }, converted } },
      ]),
    ]);

    const totalRevenue = money(orders?.revenue ?? 0);
    const totalOrders = orders?.count ?? 0;
    const uniqueCustomers = orders?.customers.length ?? 0;
    const totalLeads = leads?.count ?? 0;
    const leadsConverted = leads?.converted ?? 0;
    const conversionRate =
      totalLeads > 0 ? Math.min(100, parseFloat(((leadsConverted / totalLeads) * 100).toFixed(1))) : 0;

    return {
      totalRevenue,
      totalOrders,
      totalLeads,
      leadsConverted,
      uniqueCustomers,
      conversionRate,
    };
  }

  async getKpis(tenantId: string, filter: PerformanceFilterDto, user?: any) {
    const isSupervisor = user?.role?.toLowerCase() === 'sales_supervisor';
    const supervisorId = user ? user.userId || user.id : null;
    let teamUserIds: string[] = [];
    if (isSupervisor && supervisorId) {
      teamUserIds = await this.getSupervisedTeamUserIds(tenantId, supervisorId);
    }

    const current = await this.computePeriodSummary(
      tenantId,
      filter.startDate,
      filter.endDate,
      isSupervisor ? teamUserIds : [],
      filter.user_id,
    );

    // Previous period comparison (when both startDate & endDate exist)
    let previousPeriod: {
      conversionRate: number;
      totalRevenue: number;
      totalOrders: number;
      uniqueCustomers: number;
      conversionChangePct: number | null;
      revenueChangePct: number | null;
      ordersChangePct: number | null;
    } | null = null;

    let prevStart: string | null = null;
    let prevEnd: string | null = null;

    if (filter.startDate && filter.endDate) {
      const startMs = new Date(filter.startDate).getTime();
      const endMs = new Date(filter.endDate).getTime();
      const spanMs = endMs - startMs;
      if (Number.isFinite(spanMs) && spanMs > 0) {
        prevStart = new Date(startMs - spanMs).toISOString();
        prevEnd = new Date(startMs - 1).toISOString();
        const prev = await this.computePeriodSummary(
          tenantId,
          prevStart,
          prevEnd,
          isSupervisor ? teamUserIds : [],
          filter.user_id,
        );
        if (prev.totalOrders > 0 || prev.totalLeads > 0 || prev.totalRevenue > 0) {
          previousPeriod = {
            conversionRate: prev.conversionRate,
            totalRevenue: prev.totalRevenue,
            totalOrders: prev.totalOrders,
            uniqueCustomers: prev.uniqueCustomers,
            conversionChangePct:
              prev.conversionRate > 0
                ? Math.round((current.conversionRate - prev.conversionRate) * 10) / 10
                : null,
            revenueChangePct: computePercentChange(current.totalRevenue, prev.totalRevenue),
            ordersChangePct: computePercentChange(current.totalOrders, prev.totalOrders),
          };
        }
      }
    }

    const currency = await this.currencyOf(tenantId);

    // Company Lead Sources (respects date/scope filters)
    const chosen: Selection = {
      teamUserIds,
      userId: filter.user_id,
      from: filter.startDate,
      to: filter.endDate,
    };
    const [sources, sourceRevenue, previousSources] = await Promise.all([
      this.leadsBySource(selected(tenantId, chosen)),
      this.revenueBySource(sales(tenantId, chosen)),
      prevStart && prevEnd
        ? this.leadsBySource(selected(tenantId, { ...chosen, from: prevStart, to: prevEnd }))
        : [],
    ]);
    const prevSourceRateMap = new Map(
      previousSources.map((row): [string, number] => [
        row._id.source,
        (row.converted / row.count) * 100,
      ]),
    );
    const revenueOf = new Map(sourceRevenue.map((row) => [row._id.source, row]));

    const companyLeadSources = sources.map((row) => {
        const source = row._id.source;
        const received = row.count;
        const rate = (row.converted / received) * 100;
        const revenue = money(revenueOf.get(source)?.revenue ?? 0);
        const orderCountForSource = revenueOf.get(source)?.count ?? 0;
        const avgValue = orderCountForSource > 0 ? revenue / orderCountForSource : 0;

        const meta = resolveLeadSourceMeta(source);
        const prevRate = prevSourceRateMap.get(source);
        const diff = prevRate !== undefined ? Math.round((rate - prevRate) * 10) / 10 : 0;
        const trendChange =
          prevRate !== undefined
            ? `${diff >= 0 ? '+' : ''}${diff}%`
            : '0%';

        return {
          sourceType: source,
          sourceLabel: meta.label,
          icon: meta.icon,
          leadsReceived: received,
          leadsConverted: row.converted,
          conversionRate: parseFloat(rate.toFixed(1)),
          conversionRateFormatted: `${rate.toFixed(1)}%`,
          avgDealValue: Math.round(avgValue),
          avgDealValueFormatted: amountIn(currency, Math.round(avgValue)),
          totalRevenue: revenue,
          totalRevenueFormatted: amountIn(currency, revenue),
          marketSharePercentage:
            current.totalLeads > 0 ? Math.round((received / current.totalLeads) * 100) : 0,
          trendChange,
          trendDirection: diff < 0 ? 'down' : 'up',
        };
    });

    companyLeadSources.sort((a, b) => b.conversionRate - a.conversionRate);
    if (companyLeadSources.length > 0) {
      (companyLeadSources[0] as any).isBestPerforming = true;
    }

    // Sales by service (respects filters, most revenue first)
    const services = await this.orderRepository.aggregate<{
      _id: string;
      name: string;
      quantity: number;
      orders: string[];
      revenue: number;
    }>(sales(tenantId, chosen), [
      { $sort: { created_at: 1 } },
      { $lookup: { from: 'order_items', localField: '_id', foreignField: 'order_id', as: 'item' } },
      { $unwind: '$item' },
      {
        $group: {
          _id: '$item.service_id',
          name: { $last: '$item.name' },
          quantity: { $sum: '$item.quantity' },
          orders: { $addToSet: '$_id' },
          revenue: { $sum: '$item.total' },
        },
      },
    ]);
    const soldInAll = services.reduce((sum, { revenue }) => sum + revenue, 0);
    const serviceSales = services
      .map(({ _id, name, quantity, orders, revenue }) => {
        const percentage = soldInAll > 0 ? Math.round((revenue / soldInAll) * 100) : 0;
        return {
          serviceId: String(_id),
          name,
          quantity,
          count: orders.length,
          revenue: money(revenue),
          revenueFormatted: amountIn(currency, money(revenue)),
          percentage,
          percentageFormatted: `${percentage}%`,
        };
      })
      .sort((a, b) => b.revenue - a.revenue || b.count - a.count);

    // Weekly trends (Last 4 weeks, true lead conversion 0..100%)
    const now = new Date();
    const weeklyTrends: any[] = [];
    for (let i = 3; i >= 0; i--) {
      const weekStart = new Date(now.getTime() - (i + 1) * 7 * 24 * 60 * 60 * 1000);
      const weekEnd = new Date(now.getTime() - i * 7 * 24 * 60 * 60 * 1000);

      const week = { teamUserIds, userId: filter.user_id, from: weekStart, before: weekEnd };
      const [weekOrders, [weekLeads]] = await Promise.all([
        this.orderRepository.count({ where: sales(tenantId, week) }),
        this.leadRepository.aggregate<{ count: number; converted: number }>(selected(tenantId, week), [
          { $group: { _id: null, count: { $sum: 1 }, converted } },
        ]),
      ]);
      const weekRate = weekLeads ? (weekLeads.converted / weekLeads.count) * 100 : 0;

      weeklyTrends.push({
        label: `الأسبوع ${4 - i}`,
        value: parseFloat(weekRate.toFixed(1)),
        secondaryValue: weekOrders,
      });
    }

    const channelTrendPoints = await this.computeChannelTrendPoints(
      tenantId,
      isSupervisor ? teamUserIds : [],
      filter.user_id,
    );
    const actionableInsights = this.buildActionableInsights(
      companyLeadSources,
      previousPeriod,
    );

    return {
      totalRevenue: current.totalRevenue,
      totalOrders: current.totalOrders,
      totalLeads: current.totalLeads,
      leadsConverted: current.leadsConverted,
      uniqueCustomers: current.uniqueCustomers,
      conversionRate: current.conversionRate,
      previousPeriod,
      companyLeadSources,
      serviceSales,
      currency,
      weeklyTrends,
      channelTrendPoints,
      actionableInsights,
    };
  }

  private leadsBySource(where: Where<Lead>) {
    return this.leadRepository.aggregate<{
      _id: { source: string };
      count: number;
      converted: number;
    }>(where, [{ $group: { _id: { source: sourceOf('$source') }, count: { $sum: 1 }, converted } }]);
  }

  /** Revenue of the orders that came from a lead, for each source of those leads. */
  private revenueBySource(where: Where<Order>, perEmployee = false) {
    return this.orderRepository.aggregate<{
      _id: { userId?: string; source: string };
      count: number;
      revenue: number;
    }>(where, [
      { $match: { lead_id: { $ne: null } } },
      { $lookup: { from: 'leads', localField: 'lead_id', foreignField: '_id', as: 'lead' } },
      { $unwind: '$lead' },
      {
        $group: {
          _id: { source: sourceOf('$lead.source'), ...(perEmployee ? { userId: '$assigned_to' } : {}) },
          count: { $sum: 1 },
          revenue: { $sum: '$total_amount' },
        },
      },
    ]);
  }

  private async computeChannelTrendPoints(
    tenantId: string,
    teamUserIds: string[],
    userId?: string,
  ) {
    const now = new Date();
    const monthBuckets: Array<{ year: number; month: number; label: string; start: number; end: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const startDate = new Date(now.getFullYear(), now.getMonth() - i, 1, 0, 0, 0, 0);
      const endDate = new Date(now.getFullYear(), now.getMonth() - i + 1, 1, 0, 0, 0, 0);
      monthBuckets.push({
        year: startDate.getFullYear(),
        month: startDate.getMonth(),
        label: ARABIC_MONTHS[startDate.getMonth()] || '',
        start: startDate.getTime(),
        end: endDate.getTime(),
      });
    }

    const sixMonthsStart = new Date(monthBuckets[0].start);
    const rows = await this.leadRepository.find({
      where: selected(tenantId, { teamUserIds, userId, from: sixMonthsStart }),
      select: { source: true, stage: true, created_at: true },
    });
    const counters = monthBuckets.map(() => ({
      inTotal: 0,
      inConv: 0,
      outTotal: 0,
      outConv: 0,
    }));

    for (const r of rows) {
      const ts = r.created_at.getTime();
      const idx = monthBuckets.findIndex((b) => ts >= b.start && ts < b.end);
      if (idx === -1) continue;
      const meta = resolveLeadSourceMeta(r.source);
      const isConv = r.stage === 'converted';
      if (meta.isOutboundColdCall) {
        counters[idx].outTotal++;
        if (isConv) counters[idx].outConv++;
      } else {
        counters[idx].inTotal++;
        if (isConv) counters[idx].inConv++;
      }
    }

    return monthBuckets.map((b, idx) => {
      const c = counters[idx];
      const inRate = c.inTotal > 0 ? Math.min(100, Math.round((c.inConv / c.inTotal) * 1000) / 10) : 0;
      const outRate = c.outTotal > 0 ? Math.min(100, Math.round((c.outConv / c.outTotal) * 1000) / 10) : 0;
      return {
        label: b.label,
        value: inRate,
        secondaryValue: outRate,
      };
    });
  }

  private buildActionableInsights(
    sources: Array<{
      sourceType: string;
      sourceLabel: string;
      leadsReceived: number;
      conversionRate: number;
      conversionRateFormatted: string;
      avgDealValueFormatted: string;
    }>,
    previousPeriod: { conversionChangePct: number | null } | null,
  ) {
    const insights: Array<{
      id: string;
      type: 'opportunity' | 'warning' | 'tip';
      badge: string;
      text: string;
    }> = [];

    const substantial = sources.filter((s) => s.leadsReceived >= 3);
    if (substantial.length > 0) {
      const best = substantial[0];
      insights.push({
        id: 'top-source',
        type: 'opportunity',
        badge: 'أفضل قناة تحويل',
        text: `تحقق قناة "${best.sourceLabel}" أعلى معدل تحويل (${best.conversionRateFormatted}) بمتوسط قيمة صفقة ${best.avgDealValueFormatted} من إجمالي ${best.leadsReceived} عميلاً محتملاً.`,
      });

      const weak = [...substantial]
        .reverse()
        .find((s) => s.sourceType !== best.sourceType && s.conversionRate < 20 && s.leadsReceived >= 5);
      if (weak) {
        insights.push({
          id: 'low-source',
          type: 'warning',
          badge: 'تحتاج متابعة',
          text: `معدل التحويل في "${weak.sourceLabel}" منخفض نسبياً (${weak.conversionRateFormatted} من ${weak.leadsReceived} عميلاً) — يُنصح بمراجعة سرعة الاستجابة وجودة التأهيل.`,
        });
      }
    }

    if (previousPeriod && previousPeriod.conversionChangePct !== null) {
      const delta = previousPeriod.conversionChangePct;
      if (delta >= 2) {
        insights.push({
          id: 'period-up',
          type: 'tip',
          badge: 'تحسن في الأداء',
          text: `ارتفع معدل التحويل الإجمالي بمقدار +${delta} نقطة مئوية مقارنة بالفترة السابقة.`,
        });
      } else if (delta <= -2) {
        insights.push({
          id: 'period-down',
          type: 'warning',
          badge: 'تراجع مقارنة بالفترة السابقة',
          text: `انخفض معدل التحويل الإجمالي بمقدار ${Math.abs(delta)} نقطة مئوية مقارنة بالفترة السابقة.`,
        });
      }
    }

    return insights;
  }

  async getLeaderboard(tenantId: string, filter: PerformanceFilterDto, user?: any) {
    const isSupervisor = user?.role?.toLowerCase() === 'sales_supervisor';
    const supervisorId = user ? user.userId || user.id : null;
    let teamUserIds: string[] = [];
    if (isSupervisor && supervisorId) {
      teamUserIds = await this.getSupervisedTeamUserIds(tenantId, supervisorId);
    }

    const chosen: Selection = { teamUserIds, from: filter.startDate, to: filter.endDate };
    const assigned = { and: [{ assigned_to: Not(null) }] };
    const [orderRows, leadRows] = await Promise.all([
      this.orderRepository.aggregate<{
        _id: string;
        revenue: number;
        count: number;
        customers: string[];
      }>({ ...sales(tenantId, chosen), ...assigned }, [
        {
          $group: {
            _id: '$assigned_to',
            revenue: { $sum: '$total_amount' },
            count: { $sum: 1 },
            customers: { $addToSet: '$customer_id' },
          },
        },
      ]),
      this.leadRepository.aggregate<{ _id: string; count: number; converted: number }>(
        { ...selected(tenantId, chosen), ...assigned },
        [{ $group: { _id: '$assigned_to', count: { $sum: 1 }, converted } }],
      ),
    ]);
    const users = await this.userRepository.find({
      where: {
        tenant_id: tenantId,
        id: In([...orderRows, ...leadRows].map((row) => row._id)),
        is_test_account: false,
      },
      select: { id: true, name: true, role: true, created_at: true },
    });
    const ordersOf = new Map(orderRows.map((row) => [row._id, row]));
    const leadsOf = new Map(leadRows.map((row) => [row._id, row]));

    const merged = new Map<
      string,
      {
        userId: string;
        userName: string;
        userRole: string;
        userCreatedAt?: Date | string | null;
        revenue: number;
        ordersCount: number;
        uniqueCustomers: number;
        leadsAssigned: number;
        leadsConverted: number;
      }
    >();

    for (const user of users) {
      const orders = ordersOf.get(user.id);
      const leads = leadsOf.get(user.id);
      merged.set(user.id, {
        userId: user.id,
        userName: user.name,
        userRole: user.role,
        userCreatedAt: user.created_at,
        revenue: money(orders?.revenue ?? 0),
        ordersCount: orders?.count ?? 0,
        uniqueCustomers: orders?.customers.length ?? 0,
        leadsAssigned: leads?.count ?? 0,
        leadsConverted: leads?.converted ?? 0,
      });
    }

    const repIds = Array.from(merged.keys());
    const repSourcesMap = await this.computeRepSourcesBreakdownMap(
      tenantId,
      repIds,
      filter.startDate,
      filter.endDate,
    );
    const repTrendsMap = await this.computeRepTrendsMap(tenantId, repIds);

    // Previous period per-rep conversion delta (when date range selected)
    const prevRepConvMap = new Map<string, number>();
    if (filter.startDate && filter.endDate && repIds.length > 0) {
      const startMs = new Date(filter.startDate).getTime();
      const endMs = new Date(filter.endDate).getTime();
      const spanMs = endMs - startMs;
      if (Number.isFinite(spanMs) && spanMs > 0) {
        const previousLeads = await this.leadRepository.aggregate<{
          _id: string;
          count: number;
          converted: number;
        }>(
          selected(tenantId, {
            teamUserIds: repIds,
            from: new Date(startMs - spanMs),
            to: new Date(startMs - 1),
          }),
          [{ $group: { _id: '$assigned_to', count: { $sum: 1 }, converted } }],
        );
        for (const row of previousLeads)
          prevRepConvMap.set(row._id, Math.round((row.converted / row.count) * 1000) / 10);
      }
    }

    const baseRows = Array.from(merged.values()).map((entry) => {
      const conversionRate =
        entry.leadsAssigned > 0
          ? Math.min(100, Math.round((entry.leadsConverted / entry.leadsAssigned) * 1000) / 10)
          : 0;
      const fairScore = computeWilsonScore(entry.leadsConverted, entry.leadsAssigned);
      const tenure = formatTenureLabel(entry.userCreatedAt);
      const sourcesBreakdown = repSourcesMap.get(entry.userId) ?? [];
      const topSourceByVolume = [...sourcesBreakdown].sort(
        (a, b) => b.leadsReceived - a.leadsReceived || b.conversionRate - a.conversionRate,
      )[0];
      const totalRepSourceLeads = sourcesBreakdown.reduce((sum, s) => sum + s.leadsReceived, 0);
      const dominantSource = topSourceByVolume ? topSourceByVolume.sourceLabel : 'غير محدد';
      const dominantSourcePercentage =
        topSourceByVolume && totalRepSourceLeads > 0
          ? Math.round((topSourceByVolume.leadsReceived / totalRepSourceLeads) * 100)
          : 0;

      const prevRate = prevRepConvMap.get(entry.userId);
      const diff = prevRate !== undefined ? Math.round((conversionRate - prevRate) * 10) / 10 : 0;
      const conversionTrend = prevRate !== undefined ? `${diff >= 0 ? '+' : ''}${diff}%` : '0%';
      const conversionTrendDirection: 'up' | 'down' = diff < 0 ? 'down' : 'up';

      const trends = repTrendsMap.get(entry.userId) ?? { trendWeekly: [], trendMonthly: [] };

      return {
        userId: entry.userId,
        userName: entry.userName,
        userRole: entry.userRole,
        tenureDays: tenure.tenureDays,
        tenureLabel: tenure.tenureLabel,
        revenue: entry.revenue,
        ordersCount: entry.ordersCount,
        leadsCount: entry.leadsAssigned,
        leadsAssigned: entry.leadsAssigned,
        leadsConverted: entry.leadsConverted,
        uniqueCustomers: entry.uniqueCustomers,
        conversionRate,
        fairScore,
        isSmallSample: entry.leadsAssigned < 5,
        conversionTrend,
        conversionTrendDirection,
        dominantSource,
        dominantSourcePercentage,
        sourcesBreakdown,
        trendWeekly: trends.trendWeekly,
        trendMonthly: trends.trendMonthly,
      };
    });

    const qualified = baseRows.filter((r) => r.leadsAssigned >= 5);
    const teamAvgConversion =
      qualified.length > 0
        ? qualified.reduce((sum, r) => sum + r.conversionRate, 0) / qualified.length
        : 0;

    const rows = baseRows.map((row) => {
      const belowTeamThreshold =
        row.leadsAssigned >= 5 &&
        ((teamAvgConversion > 0 && row.conversionRate < teamAvgConversion * 0.6) ||
          (row.ordersCount === 0 && row.conversionRate < 10));
      const needsSupportAlert = Boolean(belowTeamThreshold);
      const supportAlertReason = needsSupportAlert
        ? `معدل التحويل الحالي (${row.conversionRate}%) أقل من متوسط الفريق (${teamAvgConversion.toFixed(1)}%) من عينة ${row.leadsAssigned} عميل محتمل.`
        : undefined;
      return {
        ...row,
        needsSupportAlert,
        supportAlertReason,
      };
    });

    rows.sort(
      (a, b) =>
        b.fairScore - a.fairScore ||
        b.leadsConverted - a.leadsConverted ||
        b.revenue - a.revenue,
    );

    return rows;
  }

  private async computeRepSourcesBreakdownMap(
    tenantId: string,
    repIds: string[],
    startDate?: string,
    endDate?: string,
  ) {
    const result = new Map<
      string,
      Array<{
        sourceType: string;
        sourceLabel: string;
        leadsReceived: number;
        leadsConverted: number;
        conversionRate: number;
        conversionRateFormatted: string;
        revenue: number;
        revenueFormatted: string;
      }>
    >();

    if (repIds.length === 0) return result;

    const period = { teamUserIds: repIds, from: startDate, to: endDate };
    const where = selected(tenantId, period);
    const currency = await this.currencyOf(tenantId);
    const [leadRows, revenueRows] = await Promise.all([
      this.leadRepository.aggregate<{
        _id: { userId: string; source: string };
        count: number;
        converted: number;
      }>(where, [
        {
          $group: {
            _id: { userId: '$assigned_to', source: sourceOf('$source') },
            count: { $sum: 1 },
            converted,
          },
        },
      ]),
      this.revenueBySource(sales(tenantId, period), true),
    ]);

    const revenueOf = new Map(
      revenueRows.map((row) => [`${row._id.userId}::${row._id.source}`, money(row.revenue)]),
    );

    for (const row of leadRows) {
      const { userId, source } = row._id;
      const rate = Math.round((row.converted / row.count) * 1000) / 10;
      const revenue = revenueOf.get(`${userId}::${source}`) ?? 0;

      const list = result.get(userId) ?? [];
      list.push({
        sourceType: source,
        sourceLabel: resolveLeadSourceMeta(source).label,
        leadsReceived: row.count,
        leadsConverted: row.converted,
        conversionRate: rate,
        conversionRateFormatted: `${rate}%`,
        revenue,
        revenueFormatted: amountIn(currency, revenue),
      });
      result.set(userId, list);
    }

    for (const list of result.values()) {
      list.sort((a, b) => b.conversionRate - a.conversionRate || b.leadsReceived - a.leadsReceived);
    }

    return result;
  }

  private async computeRepTrendsMap(tenantId: string, repIds: string[]) {
    const result = new Map<
      string,
      {
        trendWeekly: Array<{ label: string; conversionRate: number; orders: number }>;
        trendMonthly: Array<{ label: string; conversionRate: number; orders: number }>;
      }
    >();
    if (repIds.length === 0) return result;

    const now = new Date();
    const weekBuckets: Array<{ label: string; start: number; end: number }> = [];
    for (let i = 3; i >= 0; i--) {
      const start = now.getTime() - (i + 1) * 7 * 24 * 60 * 60 * 1000;
      const end = now.getTime() - i * 7 * 24 * 60 * 60 * 1000;
      weekBuckets.push({ label: `الأسبوع ${4 - i}`, start, end });
    }

    const monthBuckets: Array<{ label: string; start: number; end: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const s = new Date(now.getFullYear(), now.getMonth() - i, 1, 0, 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth() - i + 1, 1, 0, 0, 0, 0);
      monthBuckets.push({
        label: ARABIC_MONTHS[s.getMonth()] || '',
        start: s.getTime(),
        end: e.getTime(),
      });
    }

    const earliest = new Date(Math.min(weekBuckets[0].start, monthBuckets[0].start));

    const chosen: Selection = { teamUserIds: repIds, from: earliest };
    const [leads, orders] = await Promise.all([
      this.leadRepository.find({
        where: selected(tenantId, chosen),
        select: { assigned_to: true, stage: true, created_at: true },
      }),
      this.orderRepository.find({
        where: sales(tenantId, chosen),
        select: { assigned_to: true, created_at: true, is_historical: true, historical_order_date: true },
      }),
    ]);

    for (const repId of repIds) {
      result.set(repId, {
        trendWeekly: weekBuckets.map((b) => ({ label: b.label, conversionRate: 0, orders: 0 })),
        trendMonthly: monthBuckets.map((b) => ({ label: b.label, conversionRate: 0, orders: 0 })),
      });
    }

    const weeklyLeadStats = new Map<string, Array<{ total: number; conv: number }>>();
    const monthlyLeadStats = new Map<string, Array<{ total: number; conv: number }>>();
    for (const repId of repIds) {
      weeklyLeadStats.set(repId, weekBuckets.map(() => ({ total: 0, conv: 0 })));
      monthlyLeadStats.set(repId, monthBuckets.map(() => ({ total: 0, conv: 0 })));
    }

    for (const l of leads) {
      const ts = l.created_at.getTime();
      const wIdx = weekBuckets.findIndex((b) => ts >= b.start && ts < b.end);
      if (wIdx !== -1) {
        const arr = weeklyLeadStats.get(l.assigned_to!);
        if (arr) {
          arr[wIdx].total++;
          if (l.stage === 'converted') arr[wIdx].conv++;
        }
      }
      const mIdx = monthBuckets.findIndex((b) => ts >= b.start && ts < b.end);
      if (mIdx !== -1) {
        const arr = monthlyLeadStats.get(l.assigned_to!);
        if (arr) {
          arr[mIdx].total++;
          if (l.stage === 'converted') arr[mIdx].conv++;
        }
      }
    }

    for (const o of orders) {
      const ts = soldAt(o).getTime();
      const entry = result.get(o.assigned_to!);
      if (!entry) continue;
      const wIdx = weekBuckets.findIndex((b) => ts >= b.start && ts < b.end);
      if (wIdx !== -1) entry.trendWeekly[wIdx].orders++;
      const mIdx = monthBuckets.findIndex((b) => ts >= b.start && ts < b.end);
      if (mIdx !== -1) entry.trendMonthly[mIdx].orders++;
    }

    for (const repId of repIds) {
      const entry = result.get(repId)!;
      const wLeads = weeklyLeadStats.get(repId)!;
      const mLeads = monthlyLeadStats.get(repId)!;
      entry.trendWeekly.forEach((pt, idx) => {
        const { total, conv } = wLeads[idx];
        pt.conversionRate = total > 0 ? Math.min(100, Math.round((conv / total) * 1000) / 10) : 0;
      });
      entry.trendMonthly.forEach((pt, idx) => {
        const { total, conv } = mLeads[idx];
        pt.conversionRate = total > 0 ? Math.min(100, Math.round((conv / total) * 1000) / 10) : 0;
      });
    }

    return result;
  }
}
