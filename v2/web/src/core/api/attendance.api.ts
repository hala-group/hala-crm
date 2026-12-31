import { apiDownloadBlob, apiRequest } from './client';

export type AttendanceStatusType =
  | 'on_time'
  | 'late'
  | 'absent'
  | 'non_company_device'
  | 'out_of_shift';

export interface AttendanceRecordItem {
  id: string;
  tenant_id: string;
  user_id: string;
  shift_date: string;
  day_name_ar?: string;
  check_in_time: string | null;
  check_out_time: string | null;
  session_duration_minutes?: number | null;
  device_id: string | null;
  device_name: string | null;
  is_company_device: boolean;
  status: AttendanceStatusType;
  delay_minutes: number;
  shift_start_time: string;
  shift_end_time: string;
  timezone: string;
  ip_address: string | null;
  notes?: string | null;
  user?: {
    id: string;
    name: string;
    email: string;
    role: string;
    phone?: string;
    is_test_account?: boolean;
    supervisor?: {
      id: string;
      name: string;
    };
  };
}

export interface AttendanceKpis {
  totalRecords: number;
  onTimeCount: number;
  lateCount: number;
  nonCompanyCount: number;
  outOfShiftCount?: number;
  totalDelayMinutes: number;
  companyDeviceLogins: number;
  onTimePercentage: number;
  countedForPunctuality?: number;
}

export interface ShiftConfig {
  work_days: string[];
  shift_start_time: string;
  shift_end_time: string;
  grace_period_minutes: number;
  max_late_minutes?: number;
  min_session_minutes?: number;
  shift_timezone: string;
  auto_logout_after_minutes: number;
  current_shift_date: string;
  current_day_ar: string;
}

export interface AttendanceReportResponse {
  records: AttendanceRecordItem[];
  kpis: AttendanceKpis;
  previousKpis: AttendanceKpis | null;
  hiddenCount: number;
  shiftConfig: ShiftConfig | null;
}

export interface AttendanceReportFilters {
  startDate?: string;
  endDate?: string;
  userId?: string;
  supervisorId?: string;
  status?: string;
  excludeAdminsAndTest?: boolean;
}

function buildAttendanceParams(filters?: AttendanceReportFilters): Record<string, string | undefined> {
  if (!filters) return {};
  return {
    startDate: filters.startDate || undefined,
    endDate: filters.endDate || undefined,
    userId: filters.userId || undefined,
    supervisorId: filters.supervisorId || undefined,
    status: filters.status && filters.status !== 'all' ? filters.status : undefined,
    excludeAdminsAndTest: filters.excludeAdminsAndTest === false ? 'false' : 'true',
  };
}

export async function getAttendanceReport(
  filters?: AttendanceReportFilters,
): Promise<AttendanceReportResponse> {
  const res = await apiRequest<Partial<AttendanceReportResponse>>('/attendance/report', {
    method: 'GET',
    params: buildAttendanceParams(filters),
  });

  return {
    records: Array.isArray(res?.records) ? res.records : [],
    kpis: res?.kpis || {
      totalRecords: 0,
      onTimeCount: 0,
      lateCount: 0,
      nonCompanyCount: 0,
      outOfShiftCount: 0,
      totalDelayMinutes: 0,
      companyDeviceLogins: 0,
      onTimePercentage: 100,
    },
    previousKpis: res?.previousKpis ?? null,
    hiddenCount: Number(res?.hiddenCount || 0),
    shiftConfig: res?.shiftConfig || null,
  };
}

export async function downloadAttendanceExcel(filters?: AttendanceReportFilters): Promise<Blob> {
  const params = new URLSearchParams();
  const raw = buildAttendanceParams(filters);
  Object.entries(raw).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  const query = params.toString();
  const suffix = query ? `?${query}` : '';
  return apiDownloadBlob(`/attendance/export${suffix}`);
}

export async function sendAttendanceHeartbeat(
  deviceId: string,
  active: boolean,
): Promise<{ success: boolean; force_logout: boolean; message?: string }> {
  return apiRequest<{ success: boolean; force_logout: boolean; message?: string }>(
    '/attendance/heartbeat',
    {
      method: 'POST',
      body: JSON.stringify({ deviceId, active }),
    },
  );
}
