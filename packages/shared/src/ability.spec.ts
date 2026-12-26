import { describe, expect, it } from 'vitest';
import { defineAbilityFor, subject } from './ability.js';
import { SYSTEM_ROLES } from './permissions.js';

describe('role and account ability intersection', () => {
  const user = { id: 'user-1', tenantId: 'tenant-1' };

  it('keeps follow-up assignment independent from editing', () => {
    const item = subject('FollowUp', { tenantId: user.tenantId, accountId: 'a', ownerUserId: user.id });
    for (const permission of ['followups:manage', 'followups:manage_all'] as const) {
      const ability = defineAbilityFor(user, { permissions: [permission] }, [{ accountId: 'a', level: 'reply' }]);
      expect(ability.can('update', item)).toBe(true);
      expect(ability.can('assign', item)).toBe(false);
      expect(ability.can('read', item)).toBe(false);
    }
    expect(defineAbilityFor(user, { permissions: SYSTEM_ROLES.owner }, []).can('assign', item)).toBe(true);
  });

  it('keeps companies and individuals permissions apart', () => {
    const own = { tenantId: user.tenantId, accountId: 'a', ownerUserId: user.id };
    const ability = defineAbilityFor(user, { permissions: ['individuals:read', 'individuals:import'] }, [{ accountId: 'a', level: 'view' }]);
    expect(ability.can('read', subject('Individual', { ...own }))).toBe(true);
    expect(ability.can('read', subject('Individual', { ...own, ownerUserId: 'user-2' }))).toBe(false);
    expect(ability.can('read', subject('Individual', { ...own, accountId: 'b' }))).toBe(false);
    expect(ability.can('import', subject('IndividualImportBatch', { ...own }))).toBe(true);
    for (const resource of ['Company', 'CompanyImportBatch']) expect(ability.can('read', subject(resource, { ...own }))).toBe(false);
  });

  it('limits an agent with view membership to reads on that account', () => {
    const ability = defineAbilityFor(user, { permissions: SYSTEM_ROLES.agent }, [{ accountId: 'account-1', level: 'view' }]);
    expect(ability.can('read', subject('Conversation', { tenantId: 'tenant-1', accountId: 'account-1', assignedUserId: null }))).toBe(true);
    expect(ability.can('send', subject('Message', { tenantId: 'tenant-1', accountId: 'account-1' }))).toBe(false);
    expect(ability.can('read', subject('Conversation', { tenantId: 'tenant-1', accountId: 'account-2', assignedUserId: null }))).toBe(false);
  });

  it('keeps owner access inside the tenant', () => {
    const ability = defineAbilityFor(user, { permissions: SYSTEM_ROLES.owner }, []);
    expect(ability.can('read', subject('User', { tenantId: 'tenant-1' }))).toBe(true);
    expect(ability.can('read', subject('User', { tenantId: 'tenant-2' }))).toBe(false);
    expect(ability.can('update', subject('Contact', { tenantId: 'tenant-1' }))).toBe(true);
    expect(ability.can('update', subject('Contact', { tenantId: 'tenant-2' }))).toBe(false);
    expect(ability.can('send', subject('Message', { tenantId: 'tenant-1', accountId: 'any-account' }))).toBe(true);
  });

  it('intersects account membership levels with role permissions', () => {
    const role = { permissions: ['accounts:read', 'accounts:connect', 'messages:send'] as const };
    const ability = defineAbilityFor(user, role, [
      { accountId: 'view-account', level: 'view' },
      { accountId: 'reply-account', level: 'reply' },
      { accountId: 'manage-account', level: 'manage' }
    ]);
    expect(ability.can('read', subject('WhatsAppAccount', { tenantId: user.tenantId, _id: 'view-account' }))).toBe(true);
    expect(ability.can('connect', subject('WhatsAppAccount', { tenantId: user.tenantId, _id: 'view-account' }))).toBe(false);
    expect(ability.can('send', subject('Message', { tenantId: user.tenantId, accountId: 'reply-account' }))).toBe(true);
    expect(ability.can('connect', subject('WhatsAppAccount', { tenantId: user.tenantId, _id: 'manage-account' }))).toBe(true);
    expect(ability.can('read', subject('WhatsAppAccount', { tenantId: user.tenantId, _id: 'foreign-account' }))).toBe(false);
  });

  it('scopes manual call claims and reviews to accounts and role permissions', () => {
    const accountId = 'account-1';
    const member = defineAbilityFor(user, { permissions: ['calls:read', 'calls:claim', 'calls:review'] }, [
      { accountId, level: 'view' }
    ]);
    const otherAccount = { tenantId: user.tenantId, accountId: 'account-2' };
    expect(member.can('claim', subject('Call', { tenantId: user.tenantId, accountId }))).toBe(true);
    expect(member.can('review', subject('Call', { tenantId: user.tenantId, accountId }))).toBe(true);
    expect(member.can('review', subject('Call', otherAccount))).toBe(false);
    const reader = defineAbilityFor(user, { permissions: ['calls:read'] }, [{ accountId, level: 'view' }]);
    expect(reader.can('read', subject('Call', { tenantId: user.tenantId, accountId }))).toBe(true);
    expect(reader.can('claim', subject('Call', { tenantId: user.tenantId, accountId }))).toBe(false);
  });
});
