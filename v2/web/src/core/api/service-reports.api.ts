import { apiDownloadBlob, apiRequest } from './client';

export type ReportMetric = 'leads' | 'ordered' | 'orders' | 'without_service';
export type LeadStageKey = 'new' | 'interested' | 'negotiation' | 'converted' | 'closed';

export interface ServiceFigures {
  leads: number;
  stages: Record<LeadStageKey, number>;
  ordered: number;
  conversionRate: number;
  orders: number;
  sales: number;
}

export interface ReportService {
  id: string;
  name: string;
  domain_id: string;
  domain_name: string;
  is_active: boolean;
}

export type ServiceReportRow = ReportService & ServiceFigures;

export interface ServiceReport {
  currency: string;
  services: ServiceReportRow[];
  /** Counts a lead or an order with several services once. */
  total: ServiceFigures;
  withoutService: number | null;
}

export interface ServiceReportOptions {
  services: ReportService[];
  employees: { id: string; name: string }[];
  sources: { value: string; label: string }[];
}

export interface ReportRecord {
  id: string;
  lead_id: string | null;
  order_id: string | null;
  order_number: string | null;
  customer_name: string;
  phone: string;
  domain_name: string;
  employee: string | null;
  source: string | null;
  state: string;
  date: string;
  services: { id: string; name: string; status?: 'interested' | 'not_interested' | 'ordered'; quantity?: number; total?: number }[];
  amount: number | null;
}

export interface ReportRecordPage {
  data: ReportRecord[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}

export type ServiceReportFilter = Partial<
  Record<'startDate' | 'endDate' | 'service_id' | 'user_id' | 'source', string>
>;

export interface ReportListFilter extends ServiceReportFilter {
  metric: ReportMetric;
  stage?: string;
}

export const getServiceReport = (filter: ServiceReportFilter) =>
  apiRequest<ServiceReport>('/service-reports', { params: { ...filter } });

export const getServiceReportOptions = () => apiRequest<ServiceReportOptions>('/service-reports/options');

export const getReportRecords = (filter: ReportListFilter, page: number, pageSize: number) =>
  apiRequest<ReportRecordPage>('/service-reports/records', { params: { ...filter, page, pageSize } });

/** The whole report, or with a metric only the list behind that number. */
export function downloadServiceReport(filter: ServiceReportFilter | ReportListFilter): Promise<Blob> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value);
  return apiDownloadBlob(`/service-reports/export?${params}`);
}
