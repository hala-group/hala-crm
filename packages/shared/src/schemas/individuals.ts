import { z } from 'zod';
import { companyListQuerySchema, companyAssigneesQuerySchema, companyImportMultipartSchema, directoryFilterFields,
  type CompanyImportPreviewView, type CompanyListView, type CompanyView } from './companies.js';
import { objectIdSchema } from './identity.js';

const column = z.number().int().min(0);
export const individualImportMappingSchema = z.object({
  fullName: column,
  whatsapp: column.optional(),
  email: column.optional(),
  country: column.optional(),
  service: column.optional(),
  notes: column.optional()
}).strict()
  .refine(mapping => mapping.whatsapp !== undefined || mapping.email !== undefined, { message: 'Map a WhatsApp or email column' })
  .refine(mapping => {
    const columns = Object.values(mapping).filter(value => value !== undefined);
    return new Set(columns).size === columns.length;
  }, { message: 'Each field must use a different column' });

export const individualListQuerySchema = companyListQuerySchema;
export const individualAssigneesQuerySchema = companyAssigneesQuerySchema;
export const individualImportPreviewSchema = z.object({ accountId: objectIdSchema, mapping: individualImportMappingSchema.optional() }).strict();
export const individualImportMultipartSchema = companyImportMultipartSchema;

const selectionFields = {
  accountId: objectIdSchema,
  individualIds: z.array(objectIdSchema).min(1).max(500).optional(),
  filter: z.object(directoryFilterFields).strict().optional()
};
export const individualAssignSchema = z.object({ ...selectionFields, ownerUserIds: z.array(objectIdSchema).max(50) }).strict()
  .refine(input => Boolean(input.individualIds) !== Boolean(input.filter), { message: 'Provide individualIds or filter' })
  .refine(input => new Set(input.ownerUserIds).size === input.ownerUserIds.length, { message: 'Duplicate assignee' });
export const individualDeleteSchema = z.object({
  ...selectionFields,
  /** The number the user confirmed; a different match count stops the deletion. */
  expectedCount: z.number().int().min(1)
}).strict().refine(input => Boolean(input.individualIds) !== Boolean(input.filter), { message: 'Provide individualIds or filter' });

export const individualImportCommitSchema = z.object({
  decisions: z.array(z.object({
    rowNumber: z.number().int().positive(),
    action: z.enum(['create', 'update', 'ignore']),
    matchIndividualId: objectIdSchema.optional()
  }).strict()).max(500),
  assignment: z.object({
    ownerUserIds: z.array(objectIdSchema).min(1).max(50),
    country: z.string().trim().min(1).max(100).optional()
  }).strict()
}).strict()
  .refine(input => new Set(input.assignment.ownerUserIds).size === input.assignment.ownerUserIds.length,
    { path: ['assignment', 'ownerUserIds'], message: 'Duplicate assignee' })
  .refine(input => new Set(input.decisions.map(decision => decision.rowNumber)).size === input.decisions.length,
    { path: ['decisions'], message: 'Duplicate row decision' });

export interface IndividualView extends Omit<CompanyView, 'companyName' | 'country' | 'sector'> {
  fullName: string;
  country?: string;
  service?: string;
}

export interface IndividualListView extends Omit<CompanyListView, 'items'> { items: IndividualView[] }

export interface IndividualImportRowView extends Omit<CompanyImportPreviewView['rows'][number], 'companyName' | 'sector' | 'candidates'> {
  fullName?: string;
  service?: string;
  candidates: Array<{ individual: IndividualView; differences: Array<{ field: string; current?: string; imported?: string }> }>;
}

export interface IndividualImportPreviewView extends Omit<CompanyImportPreviewView, 'rows'> { rows: IndividualImportRowView[] }

export type IndividualImportCommitInput = z.infer<typeof individualImportCommitSchema>;
