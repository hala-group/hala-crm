import { apiRequest } from './client';
import { formatMoney } from '../utils/format';
import { computePerformanceIsoRange } from '../utils/performance';

export type PerformanceRange = 'today' | 'this_week' | 'this_month' | 'all_time' | 'custom';
export type CoreMetricType = 'conversion' | 'revenue' | 'orders' | 'customers';
export type ChartMetric = 'conversion' | 'revenue' | 'orders';
export type LeadSourceType = 'cold_call' | 'whatsapp' | 'referral' | 'website' | 'facebook' | 'direct';

export interface PerformanceDateFilter {
  range: PerformanceRange;
  startDate?: string;
  endDate?: string;
  userId?: string;
}

export interface TrendPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

export interface RepLeadSourceBreakdown {
  sourceType: LeadSourceType | string;
  sourceLabel: string;
  leadsReceived: number;
  leadsConverted: number;
  conversionRate: number;
  conversionRateFormatted: string;
  revenue: number;
  revenueFormatted: string;
}

export interface ServiceSales {
  serviceId: string;
  name: string;
  quantity: number;
  revenue: number;
  percentage: number;
  percentageFormatted: string;
  revenueFormatted: string;
}

export interface PreviousPeriodKpis {
  conversionRate: number;
  totalRevenue: number;
  totalOrders: number;
  uniqueCustomers: number;
  conversionChangePct: number | null;
  revenueChangePct: number | null;
  ordersChangePct: number | null;
}

export interface QualityKpiItem {
  title: string;
  value: string;
  change: string;
  changeType: 'success' | 'info' | 'neutral';
}

export interface LeadSourceCompanyMetric {
  sourceType: LeadSourceType | string;
  sourceLabel: string;
  leadsReceived: number;
  leadsConverted: number;
  conversionRate: number;
  conversionRateFormatted: string;
  avgDealValue: number;
  avgDealValueFormatted: string;
  totalRevenue: number;
  totalRevenueFormatted: string;
  marketSharePercentage: number;
  trendChange: string;
  trendDirection: 'up' | 'down';
  isBestPerforming?: boolean;
}

export interface ChannelTrendPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

export interface ActionableInsight {
  id: string;
  type: 'opportunity' | 'warning' | 'tip';
  badge: string;
  text: string;
}

export interface PerformanceKpis {
  conversionRate: number;
  totalRevenue: number;
  totalOrders: number;
  totalLeads: number;
  leadsConverted: number;
  uniqueCustomers: number;
  previousPeriod: PreviousPeriodKpis | null;
  companyLeadSources: LeadSourceCompanyMetric[];
  serviceSales: ServiceSales[];
  weeklyTrends: TrendPoint[];
  qualityKpis: QualityKpiItem[];
  channelTrendPoints: ChannelTrendPoint[];
  actionableInsights: ActionableInsight[];
}

export interface RepTrendPoint {
  label: string;
  conversionRate: number;
  orders: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  userRole: string;
  department: string;
  tenureDays: number;
  tenureLabel: string;
  ordersCount: number;
  revenue: number;
  leadsAssigned: number;
  leadsConverted: number;
  conversionRate: number;
  fairScore: number;
  isSmallSample: boolean;
  conversionTrend: string;
  conversionTrendDirection: 'up' | 'down';
  uniqueCustomers: number;
  dominantSource: string;
  dominantSourcePercentage: number;
  isTopPerformer: boolean;
  needsSupportAlert: boolean;
  supportAlertReason?: string;
  avatarUrl?: string;
  sourcesBreakdown: RepLeadSourceBreakdown[];
  trendWeekly: RepTrendPoint[];
  trendMonthly: RepTrendPoint[];
}

function buildDateParams(filter: PerformanceDateFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.userId) {
    params.set('user_id', filter.userId);
  }
  const isoRange = computePerformanceIsoRange(filter.range, filter.startDate, filter.endDate);
  if (isoRange.startDate) params.set('startDate', isoRange.startDate);
  if (isoRange.endDate) params.set('endDate', isoRange.endDate);
  return params;
}

function normalizeFilter(input: PerformanceRange | PerformanceDateFilter): PerformanceDateFilter {
  return typeof input === 'string' ? { range: input } : input;
}

function mapCompanySources(rawList: unknown): LeadSourceCompanyMetric[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((raw) => {
    const item = (raw || {}) as Record<string, unknown>;
    const conversionRate = Number(item.conversionRate || 0);
    const avgDealValue = Number(item.avgDealValue || 0);
    const totalRevenue = Number(item.totalRevenue || 0);
    return {
      sourceType: String(item.sourceType || 'direct'),
      sourceLabel: String(item.sourceLabel || item.sourceType || 'مباشر'),
      leadsReceived: Number(item.leadsReceived || 0),
      leadsConverted: Number(item.leadsConverted || 0),
      conversionRate,
      conversionRateFormatted: String(item.conversionRateFormatted || `${conversionRate}%`),
      avgDealValue,
      avgDealValueFormatted: String(item.avgDealValueFormatted || formatMoney(avgDealValue)),
      totalRevenue,
      totalRevenueFormatted: String(item.totalRevenueFormatted || formatMoney(totalRevenue)),
      marketSharePercentage: Number(item.marketSharePercentage || 0),
      trendChange: String(item.trendChange || '0%'),
      trendDirection: item.trendDirection === 'down' ? 'down' : 'up',
      isBestPerforming: Boolean(item.isBestPerforming),
    };
  });
}

function mapTrendPoints(rawList: unknown): TrendPoint[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((raw) => {
    const item = (raw || {}) as Record<string, unknown>;
    return {
      label: String(item.label || item.month || ''),
      value: Number(item.value ?? item.conversionRate ?? 0),
      secondaryValue:
        item.secondaryValue !== undefined
          ? Number(item.secondaryValue)
          : item.orders !== undefined
            ? Number(item.orders)
            : undefined,
    };
  });
}

export async function getPerformanceKpis(
  input: PerformanceRange | PerformanceDateFilter,
): Promise<PerformanceKpis> {
  const filter = normalizeFilter(input);
  const query = buildDateParams(filter).toString();
  const suffix = query ? `?${query}` : '';
  const res = await apiRequest<Record<string, unknown>>(`/performance/kpis${suffix}`, {
    method: 'GET',
  });
  const data = (res?.data as Record<string, unknown>) || res || {};
  const totalOrders = Number(data.totalOrders || 0);
  const conversionRate = Number(data.conversionRate || 0);

  const rawWeeklyTrends = mapTrendPoints(data.weeklyTrends);
  const weeklyTrends =
    rawWeeklyTrends.length > 0
      ? rawWeeklyTrends
      : [
          { label: 'الأسبوع 1', value: 0, secondaryValue: 0 },
          { label: 'الأسبوع 2', value: 0, secondaryValue: 0 },
          { label: 'الأسبوع 3', value: 0, secondaryValue: 0 },
          { label: 'الأسبوع 4', value: conversionRate, secondaryValue: totalOrders },
        ];

  return {
    conversionRate,
    totalRevenue: Number(data.totalRevenue || 0),
    totalOrders,
    totalLeads: Number(data.totalLeads || 0),
    leadsConverted: Number(data.leadsConverted ?? totalOrders),
    uniqueCustomers: Number(data.uniqueCustomers ?? totalOrders),
    previousPeriod: (data.previousPeriod as PreviousPeriodKpis | null) ?? null,
    companyLeadSources: mapCompanySources(data.companyLeadSources),
    serviceSales: Array.isArray(data.serviceSales) ? (data.serviceSales as ServiceSales[]) : [],
    weeklyTrends,
    qualityKpis: Array.isArray(data.qualityKpis) ? (data.qualityKpis as QualityKpiItem[]) : [],
    channelTrendPoints: mapTrendPoints(data.channelTrendPoints),
    actionableInsights: Array.isArray(data.actionableInsights)
      ? (data.actionableInsights as ActionableInsight[])
      : [],
  };
}

export async function getPerformanceLeaderboard(
  input: PerformanceRange | PerformanceDateFilter,
): Promise<LeaderboardEntry[]> {
  const filter = normalizeFilter(input);
  const query = buildDateParams(filter).toString();
  const suffix = query ? `?${query}` : '';
  const res = await apiRequest<unknown>(`/performance/leaderboard${suffix}`, {
    method: 'GET',
  });
  const list = Array.isArray(res)
    ? res
    : Array.isArray((res as { data?: unknown[] })?.data)
      ? (res as { data: unknown[] }).data
      : [];

  return list.map((raw, idx) => {
    const item = (raw || {}) as Record<string, unknown>;
    const ordersCount = Number(item.ordersCount || 0);
    const conversionRate = Number(item.conversionRate || 0);
    const tenureDays = Number(item.tenureDays ?? 0);
    const rawSources = Array.isArray(item.sourcesBreakdown) ? item.sourcesBreakdown : [];
    const sourcesBreakdown: RepLeadSourceBreakdown[] = rawSources.map((s) => {
      const src = (s || {}) as Record<string, unknown>;
      const rate = Number(src.conversionRate || 0);
      const rev = Number(src.revenue || 0);
      return {
        sourceType: String(src.sourceType || 'direct'),
        sourceLabel: String(src.sourceLabel || src.sourceType || 'مباشر'),
        leadsReceived: Number(src.leadsReceived || 0),
        leadsConverted: Number(src.leadsConverted || 0),
        conversionRate: rate,
        conversionRateFormatted: String(src.conversionRateFormatted || `${rate}%`),
        revenue: rev,
        revenueFormatted: String(src.revenueFormatted || formatMoney(rev)),
      };
    });

    const mapRepTrend = (arr: unknown): RepTrendPoint[] =>
      Array.isArray(arr)
        ? arr.map((pt) => {
            const p = (pt || {}) as Record<string, unknown>;
            return {
              label: String(p.label || ''),
              conversionRate: Number(p.conversionRate || 0),
              orders: Number(p.orders || 0),
            };
          })
        : [];

    const leadsAssigned = Number(item.leadsAssigned ?? item.leadsCount ?? 0);
    const leadsConverted = Number(item.leadsConverted ?? Math.min(leadsAssigned, ordersCount));
    const fairScore = Number(item.fairScore ?? conversionRate);
    const isSmallSample =
      typeof item.isSmallSample === 'boolean' ? item.isSmallSample : leadsAssigned < 5;
    const rawDominantPct = item.dominantSourcePercentage;

    return {
      rank: idx + 1,
      userId: String(item.userId || idx),
      userName: String(item.userName || 'موظف مبيعات'),
      userRole: String(item.userRole || 'sales_rep'),
      department: String(item.department || 'المبيعات'),
      tenureDays,
      tenureLabel: String(item.tenureLabel || (tenureDays > 0 ? `${tenureDays} يوم` : 'حديث الانضمام')),
      ordersCount,
      revenue: Number(item.revenue || 0),
      leadsAssigned,
      leadsConverted,
      conversionRate,
      fairScore,
      isSmallSample,
      conversionTrend: String(item.conversionTrend || '0%'),
      conversionTrendDirection: item.conversionTrendDirection === 'down' ? 'down' : 'up',
      uniqueCustomers: Number(item.uniqueCustomers ?? ordersCount),
      dominantSource: String(item.dominantSource || 'غير محدد'),
      dominantSourcePercentage: rawDominantPct !== undefined && rawDominantPct !== null ? Number(rawDominantPct) : 0,
      isTopPerformer: Boolean(item.isTopPerformer ?? idx === 0),
      needsSupportAlert: Boolean(item.needsSupportAlert),
      supportAlertReason: item.supportAlertReason ? String(item.supportAlertReason) : undefined,
      avatarUrl: item.avatarUrl ? String(item.avatarUrl) : undefined,
      sourcesBreakdown,
      trendWeekly: mapRepTrend(item.trendWeekly),
      trendMonthly: mapRepTrend(item.trendMonthly),
    };
  });
}
