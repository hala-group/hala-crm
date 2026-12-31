import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getDefaultHomeRoute,
  hasAnyRole,
  normalizeUserRole,
} from './permissions.ts';

describe('permissions helpers', () => {
  it('normalizes legacy supervisor and support aliases cleanly', () => {
    assert.equal(normalizeUserRole('supervisor'), 'sales_supervisor');
    assert.equal(normalizeUserRole('sales_supervisor'), 'sales_supervisor');
    assert.equal(normalizeUserRole('support'), 'tech_support');
    assert.equal(normalizeUserRole('ADMIN'), 'admin');
  });

  it('checks allowed roles matching normalized role aliases', () => {
    assert.equal(hasAnyRole('supervisor', ['admin', 'sales_supervisor']), true);
    assert.equal(hasAnyRole('sales_rep', ['admin']), false);
    assert.equal(hasAnyRole('tech_support', ['admin', 'sales_rep']), false);
  });

  it('picks default fallback home route per role', () => {
    assert.equal(getDefaultHomeRoute('tech_support'), '/orders');
    assert.equal(getDefaultHomeRoute('support'), '/orders');
    assert.equal(getDefaultHomeRoute('sales_rep'), '/');
    assert.equal(getDefaultHomeRoute('admin'), '/');
  });
});
