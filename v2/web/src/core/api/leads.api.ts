import { apiDownloadBlob, apiRequest } from './client';
import { countryName } from '../utils/countries';
import {
  formatDateShort,
  formatDateTimeShort,
  formatRelativeContact,
} from '../utils/format';
import { lastContactAt, loadAllPages, type ContactMethod, type ContactOutcome } from '../utils/leads';
import { getFollowUpBadge, isLeadStale, type FollowUpBadgeInfo } from '../utils/followup-badge';

export type LeadStage = 'interested' | 'negotiation' | 'converted' | 'closed' | string;

export interface LeadNoteItem {
  id: string;
  author: string;
  timestamp: string;
  text: string;
  type?: string;
  /** Only on contacts. */
  outcome?: string | null;
  serviceNames: string[];
}

export interface LeadServiceItem {
  id: string;
  name: string;
  /** 'not_interested': the customer was asked and does not want it any more. */
  status: 'interested' | 'not_interested' | 'ordered';
}

export interface RecordContactPayload {
  method: ContactMethod;
  outcome: ContactOutcome;
  note?: string;
  /** Every service the customer wants now. */
  service_ids?: string[];
  follow_up_at: string | null;
}

export interface LeadItem {
  id: string;
  customerId: string;
  domainId: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  /** Two-letter code. */
  country: string;
  address: string;
  location: string;
  stage: LeadStage;
  source?: string;
  repName: string;
  assignedToId: string | null;
  followUpDateRaw?: string | null;
  followUpDate: string;
  reminderNote: string;
  isDueForReminder: boolean;
  isStale: boolean;
  reminderText: string;
  followUpBadge: FollowUpBadgeInfo | null;
  /** Empty while no contact is recorded. */
  lastContactLabel: string;
  notesPreview: string;
  notes: LeadNoteItem[];
  services: LeadServiceItem[];
  createdAt?: string;
}

export interface CreateLeadPayload {
  domain_id?: string;
  customer: {
    name: string;
    phone: string;
    city: string;
    country: string;
  };
  assigned_to?: string | null;
  stage: string;
  notes?: string;
  follow_up_at?: string;
  reminder_note?: string;
  service_ids?: string[];
}

export interface UpdateLeadPayload {
  name?: string;
  phone?: string;
  city?: string;
  country?: string;
  stage?: string;
  assigned_to?: string | null;
  follow_up_at?: string | null;
  reminder_note?: string;
}

export interface BulkImportLeadsResult {
  totalProcessed: number;
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  errors: string[];
}

export function mapBackendLead(item: Record<string, unknown>): LeadItem {
  const customer = (item.customer as Record<string, unknown> | undefined) || {};
  const assignedTo = (item.assignedTo as Record<string, unknown> | undefined) || {};
  const rawNotes = Array.isArray(item.notes) ? (item.notes as Record<string, unknown>[]) : [];

  const filteredNotes: LeadNoteItem[] = rawNotes
    .filter((n) => n.type !== 'status_change' && !String(n.content || '').startsWith('تم تغيير المرحلة'))
    .reverse()
    .map((n) => {
      const authorObj =
        (n.author as Record<string, unknown> | undefined) ||
        (n.createdBy as Record<string, unknown> | undefined);
      return {
        id: String(n.id || ''),
        author: String(authorObj?.name || 'النظام'),
        timestamp: formatDateTimeShort(n.created_at as string),
        text: String(n.content || ''),
        type: String(n.type || 'general'),
        outcome: n.outcome as string | null | undefined,
        serviceNames: Array.isArray(n.service_names) ? n.service_names.map(String) : [],
      };
    });

  const interests = Array.isArray(item.interests) ? (item.interests as Record<string, unknown>[]) : [];
  const services: LeadServiceItem[] = interests.map((interest) => ({
    id: String(interest.service_id),
    name: String((interest.service as { name?: string } | undefined)?.name || ''),
    status: interest.status as LeadServiceItem['status'],
  }));

  const city = String(customer.city || '').trim();
  const country = String(customer.country || '');
  const location = [city, countryName(country)].filter(Boolean).join('، ');

  const stage = String(item.stage || 'interested');
  const followUpRaw = (item.follow_up_at as string | null) ?? null;
  const followUpBadge = getFollowUpBadge(followUpRaw, { stage });
  const isDueForReminder =
    followUpBadge !== null && followUpBadge.severity !== 'upcoming';
  const isStale = isLeadStale(followUpRaw, { stage });
  const reminderText = isDueForReminder ? followUpBadge.label : '';

  const lastContact = lastContactAt(rawNotes);

  return {
    id: String(item.id || ''),
    domainId: String(item.domain_id || ''),
    customerId: String(customer.id || ''),
    name: String(customer.name || 'عميل غير معروف'),
    phone: String(customer.phone || ''),
    email: String(customer.email || ''),
    city,
    country,
    address: String(customer.address || ''),
    location,
    stage,
    source: item.source ? String(item.source) : undefined,
    repName: String(assignedTo.name || 'غير معين'),
    assignedToId: (item.assigned_to as string | null) ?? (assignedTo.id as string | null) ?? null,
    followUpDateRaw: followUpRaw,
    followUpDate: formatDateShort(followUpRaw),
    reminderNote: String(item.reminder_note || ''),
    isDueForReminder,
    isStale,
    reminderText,
    followUpBadge,
    lastContactLabel: lastContact ? formatRelativeContact(lastContact) : '',
    notesPreview: filteredNotes[0]?.text || '',
    notes: filteredNotes,
    services,
    createdAt: item.created_at as string | undefined,
  };
}

export async function getLeads(): Promise<LeadItem[]> {
  const list = await loadAllPages((page) => getLeadsPage(`page=${page}&pageSize=100`));
  return list.map(mapBackendLead);
}

export async function getLead(id: string): Promise<LeadItem> {
  const res = await apiRequest<{ data: Record<string, unknown> }>(`/leads/${id}`, { method: 'GET' });
  return mapBackendLead(res.data);
}

/** How many leads are waiting for a follow-up now. */
export async function countDueLeads(): Promise<number> {
  return (await getLeadsPage('due=true&pageSize=1')).total;
}

async function getLeadsPage(query: string) {
  const { data, meta } = await apiRequest<{
    data: (Record<string, unknown> & { id: string })[];
    meta: { total: number; totalPages: number };
  }>(`/leads?${query}`, { method: 'GET' });
  return { data, ...meta };
}

export async function recordLeadContact(id: string, dto: RecordContactPayload): Promise<void> {
  await apiRequest(`/leads/${id}/contacts`, { method: 'POST', body: JSON.stringify(dto) });
}

/** For a service that was added by mistake. */
export async function removeLeadService(id: string, serviceId: string): Promise<void> {
  await apiRequest(`/leads/${id}/services/${serviceId}`, { method: 'DELETE' });
}

export async function createLeadFromConversation(dto: {
  conversation_id: string;
  name?: string;
  service_ids?: string[];
  note?: string;
  follow_up_at?: string;
}): Promise<{ id: string; isNew: boolean; message: string }> {
  const res = await apiRequest<{ data: { id: string }; is_new: boolean; message: string }>('/leads/from-conversation', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
  return { id: res.data.id, isNew: res.is_new, message: res.message };
}

export async function createLead(dto: CreateLeadPayload): Promise<LeadItem> {
  const res = await apiRequest<Record<string, unknown>>('/leads', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendLead(payload);
}

export async function updateLead(id: string, dto: UpdateLeadPayload): Promise<void> {
  await apiRequest(`/leads/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dto),
  });
}

export async function updateLeadStage(id: string, stage: string): Promise<void> {
  await apiRequest(`/leads/${id}/stage`, {
    method: 'PATCH',
    body: JSON.stringify({ stage }),
  });
}

export async function addLeadNote(id: string, text: string): Promise<void> {
  await apiRequest(`/leads/${id}/notes`, {
    method: 'POST',
    body: JSON.stringify({ content: text, type: 'general' }),
  });
}

export async function snoozeLeadReminder(id: string, minutes = 30): Promise<void> {
  await apiRequest(`/leads/${id}/snooze-reminder`, {
    method: 'POST',
    body: JSON.stringify({ minutes }),
  });
}

export async function completeLeadReminder(id: string): Promise<void> {
  await apiRequest(`/leads/${id}/complete-reminder`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function downloadLeadsTemplate(): Promise<Blob> {
  return apiDownloadBlob('/leads/bulk-import-template');
}

export function bulkImportLeads(formData: FormData): Promise<BulkImportLeadsResult> {
  return apiRequest<BulkImportLeadsResult>('/leads/bulk-import', {
    method: 'POST',
    body: formData,
  });
}
