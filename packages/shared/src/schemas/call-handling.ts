import { z } from 'zod';
import { objectIdSchema } from './identity.js';

export const callIdParamsSchema = z.object({ id: objectIdSchema });
export const callHandlingClaimIdSchema = z.string().uuid();
export const callHandlingReviewSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(1000).optional()
}).strict();
export type CallHandlingReviewInput = z.infer<typeof callHandlingReviewSchema>;
