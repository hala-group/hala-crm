import { z } from 'zod';

const featureFlagRuleSchema = z.object({
  enabled: z.boolean().default(false),
  tenantIds: z.array(z.string().min(1)).default([]),
  userIds: z.array(z.string().min(1)).default([])
}).strict();

export const featureFlagsSchema = z.preprocess(value => {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}, z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), featureFlagRuleSchema));

export type FeatureFlags = z.infer<typeof featureFlagsSchema>;

export interface FeatureFlagContext {
  tenantId?: string;
  userId?: string;
}

export const FEATURE_KEYS = ['follow-ups', 'companies-import', 'individuals-import', 'reports', 'email-sync', 'calls-manual-attribution'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export function enabledFeatures(flags: FeatureFlags, context: FeatureFlagContext): FeatureKey[] {
  return FEATURE_KEYS.filter(key => isFeatureEnabled(flags, key, context));
}

export function isFeatureEnabled(flags: FeatureFlags, key: string, context: FeatureFlagContext = {}): boolean {
  const rule = flags[key];
  if (!rule?.enabled) return false;
  if (rule.tenantIds.length > 0 && !context.tenantId) return false;
  if (rule.userIds.length > 0 && !context.userId) return false;
  return (rule.tenantIds.length === 0 || rule.tenantIds.includes(context.tenantId!)) &&
    (rule.userIds.length === 0 || rule.userIds.includes(context.userId!));
}
