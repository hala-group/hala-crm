import { apiRequest } from './client';

/** HH:mm in the timezone of the company's shifts; an end before the start is on the next day. */
export interface WorkingHours {
  work_days: string[];
  start_time: string;
  end_time: string;
}

export interface TeamUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  avatar_url?: string | null;
  status?: string;
  role: 'admin' | 'sales_supervisor' | 'sales_rep' | 'tech_support' | string;
  supervisor_id?: string | null;
  supervisor?: {
    id: string;
    name: string;
    email?: string;
  } | null;
  is_active: boolean;
  is_test_account?: boolean;
  /** Null while the hours of the company apply. */
  working_hours?: WorkingHours | null;
  is_online?: boolean;
  last_seen_at?: string | null;
  last_active_at?: string | null;
  created_at?: string;
}

export interface UserWorkloadStats {
  user_id: string;
  user_name: string;
  user_role: string;
  total_leads: number;
  open_leads: number;
  total_orders: number;
  active_orders: number;
}

export interface ReassignDataDto {
  from_user_id: string;
  to_user_id: string;
  reassign_leads?: boolean;
  leads_scope?: 'open_only' | 'all';
  reassign_orders?: boolean;
  orders_scope?: 'active_only' | 'all';
}

export interface ReassignDataResult {
  success: boolean;
  from_user_name: string;
  to_user_name: string;
  reassigned_leads_count: number;
  reassigned_orders_count: number;
  message: string;
}

export async function getUsers(): Promise<TeamUser[]> {
  const res = await apiRequest<unknown>('/users', { method: 'GET' });
  if (Array.isArray(res)) return res as TeamUser[];
  if (res && typeof res === 'object' && Array.isArray((res as { data?: unknown[] }).data)) {
    return (res as { data: TeamUser[] }).data;
  }
  return [];
}

export async function getUserWorkloadStats(userId: string): Promise<UserWorkloadStats> {
  return apiRequest<UserWorkloadStats>(`/users/${userId}/workload-stats`, {
    method: 'GET',
  });
}

export async function reassignUserData(dto: ReassignDataDto): Promise<ReassignDataResult> {
  return apiRequest<ReassignDataResult>('/users/reassign-data', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
}
