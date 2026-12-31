import { apiRequest } from './client';

export interface DashboardKpis {
  expiringOrders?: number;
  openOrders?: number;
  totalOrders?: number;
  totalLeads?: number;
  totalRevenue?: number;
}

export interface DashboardFollowup {
  id: string;
  name: string;
  category: 'renewal' | 'lead' | 'support';
  statusType: string;
  statusLabel: string;
  phone: string;
  actionIcon?: string;
  actionTitle?: string;
  orderId?: string;
  leadId?: string;
}

export interface RecentActivityOrder {
  id: string;
  order_number?: string;
  created_at: string;
  customer?: {
    name?: string;
  };
}

export interface DashboardSummaryPayload {
  kpis?: DashboardKpis;
  followups?: DashboardFollowup[];
  funnel?: Record<string, number>;
  recentActivity?: RecentActivityOrder[];
}

export async function getDashboardSummary(filter?: { user_id?: string }): Promise<DashboardSummaryPayload> {
  const res = await apiRequest<{ data?: DashboardSummaryPayload } & DashboardSummaryPayload>(
    '/dashboard/summary',
    {
      method: 'GET',
      params: filter?.user_id ? { user_id: filter.user_id } : undefined,
    }
  );
  return res?.data ?? res ?? {};
}
