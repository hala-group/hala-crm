import { ENV } from '../config/env';
import type { WhatsAppConnection, WhatsAppLinkError } from '../utils/whatsapp';
import { apiDownloadBlob, apiRequest } from './client';
import type { TeamUser, WorkingHours } from './users.api';

export interface TenantSettings {
  id: string;
  name: string;
  slug: string;
  email: string | null;
  currency: string;
  /** Two-letter code. */
  country: string;
  timezone: string;
  logo_url: string | null;
  is_active: boolean;
  work_days?: string[];
  shift_start_time?: string;
  shift_end_time?: string;
  grace_period_minutes?: number;
  max_late_minutes?: number;
  min_session_minutes?: number;
  shift_timezone?: string;
  require_company_device?: boolean;
  auto_logout_after_minutes?: number;
  absence_alert_minutes?: number;
  renewal_reminder_days?: number;
  renewal_reminder_template?: string | null;
  invoice_name?: string | null;
  invoice_address?: string | null;
  invoice_phone?: string | null;
  invoice_email?: string | null;
  invoice_website?: string | null;
  invoice_tax_number?: string | null;
  invoice_footer?: string | null;
}

export interface UserDeviceItem {
  id: string;
  user_id: string;
  device_name: string;
  browser?: string | null;
  os?: string | null;
  ip_address?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  is_company_device: boolean;
  approved_at?: string | null;
  last_used_at?: string | null;
  created_at: string;
  user?: {
    id: string;
    name: string;
    email: string;
    role: string;
    avatar_url?: string | null;
  } | null;
}

// WhatsApp numbers
export interface WhatsAppAccountItem {
  id: string;
  domain_id: string;
  name: string;
  /** Read from the phone; empty before the first link. */
  phone_number: string | null;
  is_default: boolean;
  status: 'active' | 'inactive';
  connection: WhatsAppConnection;
  connection_error: WhatsAppLinkError | null;
}

export type WhatsAppAccountInput = Pick<WhatsAppAccountItem, 'domain_id' | 'name' | 'is_default' | 'status'>;

export interface WhatsAppLink extends Pick<WhatsAppAccountItem, 'connection' | 'connection_error' | 'phone_number'> {
  /** The code to scan now. */
  qr: string | null;
  engine_running: boolean;
}

// Audit Logs
export interface AuditLogItem {
  id: string;
  tenant_id: string;
  user_id?: string | null;
  user?: {
    id: string;
    name: string;
    email: string;
    role: string;
    avatar_url?: string | null;
  } | null;
  action: string;
  module: string;
  entity_type: string;
  entity_id: string;
  entity_name?: string | null;
  description?: string | null;
  old_values?: Record<string, unknown> | null;
  new_values?: Record<string, unknown> | null;
  ip_address?: string | null;
  user_agent?: string | null;
  created_at: string;
}

export interface AuditLogStats {
  today_count: number;
  week_count: number;
  total_count: number;
  active_users_count: number;
  critical_actions_count: number;
}

export interface AuditLogPaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AuditLogSearchFilters {
  search?: string;
  module?: string;
  action?: string;
  user_id?: string;
  from_date?: string;
  to_date?: string;
  include_logins?: boolean;
  sensitive_only?: boolean;
  page?: number;
  pageSize?: number;
}

// Users CRUD
export async function createUser(dto: {
  name: string;
  email: string;
  password: string;
  role: string;
  phone?: string;
  is_test_account?: boolean;
  working_hours?: WorkingHours | null;
}): Promise<TeamUser> {
  return apiRequest<TeamUser>('/users', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
}

export async function updateUser(
  id: string,
  dto: {
    name?: string;
    email?: string;
    role?: string;
    phone?: string | null;
    is_test_account?: boolean;
    working_hours?: WorkingHours | null;
  },
): Promise<TeamUser> {
  return apiRequest<TeamUser>(`/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dto),
  });
}

export async function setUserStatus(id: string, isActive: boolean): Promise<TeamUser> {
  return apiRequest<TeamUser>(`/users/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active: isActive }),
  });
}

export async function resetUserPassword(id: string, newPassword: string): Promise<void> {
  await apiRequest(`/users/${id}/reset-password`, {
    method: 'PATCH',
    body: JSON.stringify({ new_password: newPassword }),
  });
}

export async function deleteUser(id: string): Promise<void> {
  await apiRequest(`/users/${id}`, { method: 'DELETE' });
}

// Tenant settings
export async function getTenantSettings(): Promise<TenantSettings> {
  return apiRequest<TenantSettings>('/tenants/settings', { method: 'GET' });
}

export async function updateTenantSettings(dto: {
  name?: string;
  email?: string | null;
  currency?: string;
  country?: string;
  timezone?: string;
  work_days?: string[];
  shift_start_time?: string;
  shift_end_time?: string;
  grace_period_minutes?: number;
  max_late_minutes?: number;
  min_session_minutes?: number;
  shift_timezone?: string;
  require_company_device?: boolean;
  auto_logout_after_minutes?: number;
  absence_alert_minutes?: number;
  renewal_reminder_days?: number;
  renewal_reminder_template?: string;
  invoice_name?: string;
  invoice_address?: string;
  invoice_phone?: string;
  invoice_email?: string;
  invoice_website?: string;
  invoice_tax_number?: string;
  invoice_footer?: string;
}): Promise<TenantSettings> {
  return apiRequest<TenantSettings>('/tenants/settings', {
    method: 'PATCH',
    body: JSON.stringify(dto),
  });
}

/** Address of the uploaded logo; null while the Hala logo is in use. */
export const tenantLogoUrl = (tenant: Pick<TenantSettings, 'logo_url'> | null): string | null =>
  tenant?.logo_url ? `${ENV.apiUrl}${tenant.logo_url}` : null;

export function uploadTenantLogo(file: File): Promise<TenantSettings> {
  const body = new FormData();
  body.append('file', file);
  return apiRequest<TenantSettings>('/tenants/logo', { method: 'POST', body });
}

export function removeTenantLogo(): Promise<TenantSettings> {
  return apiRequest<TenantSettings>('/tenants/logo', { method: 'DELETE' });
}

// User Devices
export async function getUserDevices(status?: string): Promise<UserDeviceItem[]> {
  const query = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiRequest<unknown>(`/user-devices${query}`, { method: 'GET' });
  return Array.isArray(res) ? (res as UserDeviceItem[]) : [];
}

export async function approveUserDevice(
  id: string,
  isCompanyDevice = false,
): Promise<UserDeviceItem> {
  return apiRequest<UserDeviceItem>(`/user-devices/${id}/approve`, {
    method: 'PATCH',
    body: JSON.stringify({ is_company_device: isCompanyDevice }),
  });
}

export async function rejectUserDevice(id: string): Promise<UserDeviceItem> {
  return apiRequest<UserDeviceItem>(`/user-devices/${id}/reject`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
}

export async function revokeUserDevice(id: string): Promise<UserDeviceItem> {
  return apiRequest<UserDeviceItem>(`/user-devices/${id}/revoke`, {
    method: 'PATCH',
    body: JSON.stringify({}),
  });
}

export async function toggleCompanyDevice(
  id: string,
  isCompanyDevice?: boolean,
): Promise<UserDeviceItem> {
  return apiRequest<UserDeviceItem>(`/user-devices/${id}/toggle-company-device`, {
    method: 'PATCH',
    body: JSON.stringify(
      typeof isCompanyDevice === 'boolean' ? { is_company_device: isCompanyDevice } : {},
    ),
  });
}

export async function renameUserDevice(id: string, deviceName: string): Promise<UserDeviceItem> {
  return apiRequest<UserDeviceItem>(`/user-devices/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ device_name: deviceName }),
  });
}

// WhatsApp numbers
export function getWhatsAppNumbers(): Promise<{ data: WhatsAppAccountItem[]; engine_running: boolean }> {
  return apiRequest('/whatsapp/accounts', { method: 'GET' });
}

export async function getWhatsAppAccounts(): Promise<WhatsAppAccountItem[]> {
  return (await getWhatsAppNumbers()).data;
}

export function createWhatsAppAccount(dto: WhatsAppAccountInput): Promise<WhatsAppAccountItem> {
  return apiRequest('/whatsapp/accounts', { method: 'POST', body: JSON.stringify(dto) });
}

export function updateWhatsAppAccount(id: string, dto: Partial<WhatsAppAccountInput>): Promise<WhatsAppAccountItem> {
  return apiRequest(`/whatsapp/accounts/${id}`, { method: 'PUT', body: JSON.stringify(dto) });
}

/** Brings the earlier conversations of a moved number to its present domain. */
export function moveConversations(id: string, from_domain_id: string): Promise<{ moved: number }> {
  return apiRequest(`/inbox/accounts/${id}/move-conversations`, { method: 'POST', body: JSON.stringify({ from_domain_id }) });
}

export async function deleteWhatsAppAccount(id: string): Promise<void> {
  await apiRequest(`/whatsapp/accounts/${id}`, { method: 'DELETE' });
}

/** The state of the link, with the code to scan. */
export function getWhatsAppLink(id: string): Promise<WhatsAppLink> {
  return apiRequest(`/whatsapp/accounts/${id}/link`, { method: 'GET' });
}

export function linkWhatsAppAccount(id: string): Promise<WhatsAppLink> {
  return apiRequest(`/whatsapp/accounts/${id}/link`, { method: 'POST' });
}

export function unlinkWhatsAppAccount(id: string): Promise<WhatsAppLink> {
  return apiRequest(`/whatsapp/accounts/${id}/link`, { method: 'DELETE' });
}

// Audit Logs
export async function searchAuditLogs(filters?: AuditLogSearchFilters): Promise<{
  data: AuditLogItem[];
  meta: AuditLogPaginationMeta;
}> {
  return apiRequest<{ data: AuditLogItem[]; meta: AuditLogPaginationMeta }>(
    '/audit-logs/search',
    {
      method: 'POST',
      body: JSON.stringify(filters || {}),
    },
  );
}

export async function getAuditLogStats(): Promise<AuditLogStats> {
  const res = await apiRequest<Record<string, unknown>>('/audit-logs/stats', { method: 'GET' });
  return {
    today_count: Number(res?.today_count ?? res?.total_today ?? 0),
    week_count: Number(res?.week_count ?? res?.total_week ?? 0),
    total_count: Number(res?.total_count ?? 0),
    active_users_count: Number(res?.active_users_count ?? res?.active_users_today ?? 0),
    critical_actions_count: Number(res?.critical_actions_count ?? res?.critical_count ?? 0),
  };
}

export async function exportAuditLogsCsv(filters?: AuditLogSearchFilters): Promise<Blob> {
  return apiDownloadBlob('/audit-logs/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(filters || {}),
  });
}
