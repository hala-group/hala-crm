import { z } from 'zod';
import { objectIdSchema } from './identity.js';

export const followUpCreateSchema = z.object({
  accountId: objectIdSchema,
  contactId: objectIdSchema,
  ownerUserId: objectIdSchema.optional(),
  dueAt: z.iso.datetime({ offset: true }),
  note: z.string().trim().min(1).max(1000)
}).strict();

export const followUpUpdateSchema = z.object({
  dueAt: z.iso.datetime({ offset: true }).optional(),
  ownerUserId: objectIdSchema.optional(),
  note: z.string().trim().min(1).max(1000).optional()
}).strict().refine(value => Object.keys(value).length > 0);

export const followUpCloseSchema = z.object({
  outcome: z.enum(['contacted', 'no_answer', 'closed'])
}).strict();

export const followUpListQuerySchema = z.object({
  bucket: z.enum(['today', 'overdue', 'upcoming', 'completed']).default('today'),
  accountId: objectIdSchema.optional()
}).strict();

export const followUpOwnerSchema = z.object({
  accountId: objectIdSchema,
  ownerUserId: objectIdSchema.nullable()
}).strict();

export type FollowUpCreateInput = z.infer<typeof followUpCreateSchema>;
export type FollowUpUpdateInput = z.infer<typeof followUpUpdateSchema>;
export type FollowUpCloseInput = z.infer<typeof followUpCloseSchema>;
export type FollowUpListQuery = z.infer<typeof followUpListQuerySchema>;
export type FollowUpOwnerInput = z.infer<typeof followUpOwnerSchema>;
