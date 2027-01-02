import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasAnyRole, isAdminRole, normalizeUserRole } from './permissions.ts';

describe('permissions helpers', () => {
  it('knows administrators and sales employees only', () => {
    assert.equal(normalizeUserRole(' ADMIN '), 'admin');
    for (const role of ['sales_rep', 'sales_supervisor', 'tech_support', 'administrator']) {
      assert.equal(normalizeUserRole(role), 'sales_rep');
      assert.equal(isAdminRole(role), false);
    }
    assert.equal(normalizeUserRole(null), '');
  });

  it('checks the allowed roles', () => {
    assert.equal(hasAnyRole('admin', ['admin']), true);
    assert.equal(hasAnyRole('sales_supervisor', ['admin']), false);
    assert.equal(hasAnyRole(undefined, ['admin', 'sales_rep']), false);
    assert.equal(hasAnyRole('sales_rep'), true);
  });
});
