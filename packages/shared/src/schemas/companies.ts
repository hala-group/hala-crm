import { z } from 'zod';
import { objectIdSchema } from './identity.js';

export const companyImportMappingSchema = z.object({
  companyName: z.number().int().min(0),
  country: z.number().int().min(0),
  sector: z.number().int().min(0).optional(),
  whatsapp: z.number().int().min(0).optional(),
  email: z.number().int().min(0).optional(),
  notes: z.number().int().min(0).optional()
}).strict().superRefine((mapping, context) => {
  const columns = Object.values(mapping).filter((value): value is number => value !== undefined);
  if (new Set(columns).size !== columns.length) context.addIssue({ code: 'custom', message: 'Each field must use a different column' });
});

export const COMPANY_PAGE_SIZE = 50;
export const directoryFilterFields = {
  q: z.string().trim().max(100).optional(),
  country: z.string().trim().max(100).optional(),
  owner: z.enum(['me', 'unassigned']).optional()
};
export const companyListQuerySchema = z.object({
  accountId: objectIdSchema, ...directoryFilterFields,
  page: z.coerce.number().int().min(1).max(10_000).default(1)
}).strict();
export const companyAssignSchema = z.object({
  accountId: objectIdSchema,
  companyIds: z.array(objectIdSchema).min(1).max(500).optional(),
  filter: z.object(directoryFilterFields).strict().optional(),
  ownerUserIds: z.array(objectIdSchema).max(50)
}).strict().refine(input => Boolean(input.companyIds) !== Boolean(input.filter), { message: 'Provide companyIds or filter' })
  .refine(input => new Set(input.ownerUserIds).size === input.ownerUserIds.length, { message: 'Duplicate assignee' });
export const companyDeleteSchema = z.object({
  accountId: objectIdSchema,
  companyIds: z.array(objectIdSchema).min(1).max(500).optional(),
  filter: z.object(directoryFilterFields).strict().optional(),
  /** The number the user confirmed; a different match count stops the deletion. */
  expectedCount: z.number().int().min(1)
}).strict().refine(input => Boolean(input.companyIds) !== Boolean(input.filter), { message: 'Provide companyIds or filter' });
export const companyAssigneesQuerySchema = z.object({ accountId: objectIdSchema }).strict();
export const companyImportPreviewSchema = z.object({
  accountId: objectIdSchema,
  mapping: companyImportMappingSchema.optional()
}).strict();
export const companyImportMultipartSchema = z.object({ accountId: objectIdSchema, mapping: z.string().optional() }).strict();

export const companyImportDecisionSchema = z.object({
  rowNumber: z.number().int().positive(),
  action: z.enum(['create', 'update', 'ignore']),
  matchCompanyId: objectIdSchema.optional()
}).strict();

export const companyImportCommitSchema = z.object({
  decisions: z.array(companyImportDecisionSchema).max(500),
  assignment: z.object({
    ownerUserIds: z.array(objectIdSchema).min(1).max(50),
    country: z.string().trim().min(1).max(100).optional()
  }).strict()
}).strict().superRefine((input, context) => {
  if (new Set(input.assignment.ownerUserIds).size !== input.assignment.ownerUserIds.length) {
    context.addIssue({ code: 'custom', path: ['assignment', 'ownerUserIds'], message: 'Duplicate assignee' });
  }
  if (new Set(input.decisions.map(decision => decision.rowNumber)).size !== input.decisions.length) {
    context.addIssue({ code: 'custom', path: ['decisions'], message: 'Duplicate row decision' });
  }
});

export interface CompanyView {
  _id: string;
  accountId: string;
  companyName: string;
  country: string;
  sector?: string;
  whatsapp?: string;
  email?: string;
  notes?: string;
  ownerUserId?: string;
  ownerName?: string;
  sourceName?: string;
  canStartChat: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyListView {
  items: CompanyView[];
  total: number;
  page: number;
  pageSize: number;
  countries: string[];
}

export interface CompanyAssigneeView { _id: string; name: string }

export interface CompanyImportCandidateView {
  company: CompanyView;
  differences: Array<{ field: string; current?: string; imported?: string }>;
}

export interface CompanyImportRowView {
  rowNumber: number;
  companyName?: string;
  country?: string;
  sector?: string;
  whatsapp?: string;
  email?: string;
  notes?: string;
  status: 'new' | 'duplicate' | 'ambiguous' | 'invalid';
  reason?: string;
  duplicateRowNumber?: number;
  candidates: CompanyImportCandidateView[];
}

export interface CompanyImportPreviewView {
  batchId: string;
  accountId: string;
  fingerprint: string;
  status: 'preview' | 'processing' | 'committed';
  headers: string[];
  counts: { total: number; new: number; duplicate: number; ambiguous: number; invalid: number };
  rows: CompanyImportRowView[];
  committedAt?: string;
  result?: { created: number; updated: number; ignored: number; assigned: number };
}

export type CompanyImportMapping = z.infer<typeof companyImportMappingSchema>;
export type CompanyImportPreviewInput = z.infer<typeof companyImportPreviewSchema>;
export type CompanyListQuery = z.infer<typeof companyListQuerySchema>;
export type CompanyAssignInput = z.infer<typeof companyAssignSchema>;
export type CompanyImportCommitInput = z.infer<typeof companyImportCommitSchema>;
