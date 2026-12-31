import { apiRequest } from './client';
import { mapBackendLead, type LeadItem } from './leads.api';
import type { ListMapping } from '../utils/lead-distributions';

/** What an employee has to finish before more numbers appear. */
export interface CurrentBatch {
  name: string | null;
  batch: number | null;
  done: number;
  /** Numbers whose turn comes later. */
  waiting: number;
  /** Numbers of the batch in domains other than the chosen one. */
  elsewhere: number;
  leads: LeadItem[];
}

export type QueueStatus = 'waiting' | 'open' | 'done' | 'dropped';

export interface DistributionEmployee extends Record<QueueStatus, number> {
  /** Empty for numbers of a deleted employee. */
  user_id: string | null;
  name: string | null;
}

export interface Distribution {
  id: string;
  name: string;
  domain_id: string;
  batch_size: number;
  created_at: string;
  created_by_name: string | null;
  outcomes: Record<string, number>;
  employees: DistributionEmployee[];
}

export interface DistributionNumber {
  id: string;
  phone: string;
  name: string | null;
  status: QueueStatus;
  batch: number | null;
  outcome: string | null;
  feedback: string | null;
  finished_at: string | null;
  lead_id: string | null;
  user_name: string | null;
}

interface Page<T> {
  data: T[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}

export interface ListSheet {
  headers: string[];
  samples: string[][];
}

export interface ListReview {
  id: string;
  ready: number;
  refused: number;
  /** Not all of them when there are very many. */
  problems: { row: number; text: string; reason: string }[];
}

const BASE = '/lead-distributions';

function form({ file, ...fields }: { file: File } & Record<string, unknown>): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields))
    if (value !== undefined && value !== '') body.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  body.append('file', file);
  return body;
}

export async function getCurrentBatch(): Promise<CurrentBatch> {
  const batch = await apiRequest<Omit<CurrentBatch, 'leads'> & { leads: Record<string, unknown>[] }>(`${BASE}/current`, { method: 'GET' });
  return { ...batch, leads: batch.leads.map(mapBackendLead) };
}

export const readListFile = (source: { file: File; domain_id?: string }) =>
  apiRequest<ListSheet>(`${BASE}/preview`, { method: 'POST', body: form(source) });

export const reviewList = (source: { file: File; domain_id?: string; mapping: ListMapping }) =>
  apiRequest<ListReview>(`${BASE}/preview`, { method: 'POST', body: form(source) });

export const createDistribution = (source: {
  file: File;
  domain_id?: string;
  mapping: ListMapping;
  id: string;
  name: string;
  user_ids: string[];
  batch_size: number;
}) => apiRequest<{ id: string; created: number }>(BASE, { method: 'POST', body: form(source) });

export const getDistributions = (page: number, pageSize: number) =>
  apiRequest<Page<Distribution>>(`${BASE}?page=${page}&pageSize=${pageSize}`, { method: 'GET' });

export function getDistributionNumbers(id: string, query: { page: number; pageSize: number; user_id?: string; status?: string }) {
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value).map(([key, value]) => [key, String(value)]));
  return apiRequest<Page<DistributionNumber>>(`${BASE}/${id}/items?${search}`, { method: 'GET' });
}

export const transferNumbers = (id: string, from_user_id: string | null, to_user_id: string) =>
  apiRequest<{ moved: number }>(`${BASE}/${id}/transfer`, { method: 'POST', body: JSON.stringify({ from_user_id, to_user_id }) });

export const cancelWaiting = (id: string) => apiRequest<{ cancelled: number }>(`${BASE}/${id}/waiting`, { method: 'DELETE' });
