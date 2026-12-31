import { apiRequest } from './client';
import type { ColumnMapping, DirectoryKind, RowDecision } from '../utils/directory';

export interface DirectoryItem {
  id: string;
  domain_id: string;
  name: string;
  country: string | null;
  detail: string | null;
  whatsapp: string | null;
  email: string | null;
  notes: string | null;
  owner_id: string | null;
  owner_name: string | null;
  source_name: string | null;
}

export interface DirectoryFilter {
  kind: DirectoryKind;
  domain_id?: string;
  query?: string;
  country?: string;
  /** "me", "unassigned" or an employee. */
  owner?: string;
}

export interface DirectoryPage {
  data: DirectoryItem[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
  countries: string[];
}

/** Without `ids`, everything that matches the filter. */
export type DirectorySelection = DirectoryFilter & { ids?: string[]; expected_count: number };

export interface ImportSheet {
  headers: string[];
  samples: { row: number; cells: string[] }[];
}

export interface ImportRow {
  row: number;
  name: string | null;
  country: string | null;
  whatsapp: string | null;
  email: string | null;
  status: 'new' | 'duplicate' | 'ambiguous' | 'invalid';
  reason: string | null;
  matches: {
    id: string;
    name: string;
    differences: { field: string; current: string | null; imported: string | null }[];
  }[];
}

export interface ImportReview {
  import_id: string;
  review: string;
  rows: ImportRow[];
}

export interface ImportResult {
  created: number;
  updated: number;
  ignored: number;
  assigned: number;
}

const post = <T>(path: string, body: object) =>
  apiRequest<T>(`/directory/${path}`, { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body) });

export const searchDirectory = (filter: DirectoryFilter & { page: number; pageSize: number }) => post<DirectoryPage>('search', filter);
export const assignDirectory = (selection: DirectorySelection & { owner_ids: string[] }) =>
  post<{ assigned: number }>('assign', selection);
export const deleteDirectory = (selection: DirectorySelection) => post<{ deleted: number }>('delete', selection);

interface ImportSource {
  kind: DirectoryKind;
  domain_id?: string;
  file: File;
}

function importForm({ file, ...fields }: ImportSource & Record<string, unknown>): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields))
    if (value !== undefined && value !== '') body.append(key, typeof value === 'string' ? value : JSON.stringify(value));
  body.append('file', file);
  return body;
}

export const readImportFile = (source: ImportSource) => post<ImportSheet>('imports/preview', importForm({ ...source }));
export const reviewImport = (source: ImportSource & { mapping: ColumnMapping }) =>
  post<ImportReview>('imports/preview', importForm({ ...source }));
export const commitImport = (
  source: ImportSource & {
    mapping: ColumnMapping;
    import_id: string;
    review: string;
    decisions: (RowDecision & { row: number })[];
    owner_ids: string[];
    country?: string;
  },
) => post<ImportResult>('imports', importForm({ ...source }));
