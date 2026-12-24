import { z } from 'zod';

export const AUDIT_CATEGORIES = ['permissions', 'assignments', 'data', 'accounts', 'messages', 'sessions'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const auditListQuerySchema = z.object({
  category: z.enum(AUDIT_CATEGORIES).optional(),
  cursor: z.string().regex(/^\d{1,16}_[a-f\d]{24}$/i).optional()
}).strict();
