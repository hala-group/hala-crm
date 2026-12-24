import { describe, expect, it } from 'vitest';
import { enabledFeatures, featureFlagsSchema, isFeatureEnabled } from './feature-flags.js';

describe('feature flags', () => {
  const flags = featureFlagsSchema.parse({
    'follow-ups': { enabled: true, tenantIds: ['tenant-a'], userIds: ['user-a'] },
    reports: { enabled: false }
  });

  it('enables a targeted flag only for the matching tenant and user', () => {
    expect(isFeatureEnabled(flags, 'follow-ups', { tenantId: 'tenant-a', userId: 'user-a' })).toBe(true);
    expect(isFeatureEnabled(flags, 'follow-ups', { tenantId: 'tenant-b', userId: 'user-a' })).toBe(false);
    expect(isFeatureEnabled(flags, 'follow-ups', { tenantId: 'tenant-a', userId: 'user-b' })).toBe(false);
  });

  it('keeps missing and disabled flags off', () => {
    expect(isFeatureEnabled(flags, 'missing', { tenantId: 'tenant-a', userId: 'user-a' })).toBe(false);
    expect(isFeatureEnabled(flags, 'reports', { tenantId: 'tenant-a', userId: 'user-a' })).toBe(false);
  });

  it('rejects invalid flag keys and unexpected rule fields', () => {
    expect(() => featureFlagsSchema.parse({ 'Follow Ups': { enabled: true } })).toThrow();
    expect(() => featureFlagsSchema.parse({ reports: { enabled: true, rollout: 50 } })).toThrow();
  });

  it('lists only features enabled for the given user', () => {
    const flags = featureFlagsSchema.parse({ 'follow-ups': { enabled: true }, reports: { enabled: true, userIds: ['u1'] }, 'email-sync': { enabled: false } });
    expect(enabledFeatures(flags, { tenantId: 't1', userId: 'u2' })).toEqual(['follow-ups']);
    expect(enabledFeatures(flags, { tenantId: 't1', userId: 'u1' })).toEqual(['follow-ups', 'reports']);
  });
});
