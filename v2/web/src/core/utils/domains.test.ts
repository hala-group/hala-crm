import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Domain } from '../api/domains.api';
import {
  applyLoadedDomains,
  canWorkInDomain,
  chooseRequestDomain,
  defaultDomainId,
  INITIAL_DOMAIN_STATE,
  isDomainScoped,
  withRequestDomain,
} from './domains.ts';

const domain = (id: string, over: Partial<Domain> = {}): Domain => ({
  id, name: id, sort_order: 0, is_active: true, services: [], member_ids: [], ...over,
});
const two = [domain('a'), domain('b')];

describe('isDomainScoped', () => {
  it('covers lists and reports only', () => {
    assert.equal(isDomainScoped('GET', '/leads'), true);
    assert.equal(isDomainScoped(undefined, '/performance/kpis?range=today'), true);
    assert.equal(isDomainScoped('GET', '/service-reports/export?source=other'), true);
    assert.equal(isDomainScoped('POST', '/leads'), false);
    assert.equal(isDomainScoped('GET', '/leads/123'), false);
    assert.equal(isDomainScoped('GET', '/whatsapp/accounts'), false);
  });
});

describe('withRequestDomain', () => {
  it('runs again with the new domain when the choice changes in flight', async () => {
    chooseRequestDomain('a');
    const seen: Array<string | null> = [];
    const result = await withRequestDomain(async (id) => {
      seen.push(id);
      if (seen.length === 1) chooseRequestDomain('b');
      return `data of ${id}`;
    });
    assert.deepEqual(seen, ['a', 'b']);
    assert.equal(result, 'data of b');
  });

  it('drops an error of the previous domain but reports one of the current', async () => {
    chooseRequestDomain('a');
    let calls = 0;
    const result = await withRequestDomain(async () => {
      calls += 1;
      if (calls === 1) {
        chooseRequestDomain(null);
        throw new Error('old');
      }
      return 'ok';
    });
    assert.equal(result, 'ok');
    await assert.rejects(withRequestDomain(async () => { throw new Error('now'); }), /now/);
  });
});

describe('applyLoadedDomains', () => {
  it('restores a stored choice only if the user still reaches it and has several domains', () => {
    assert.equal(applyLoadedDomains(INITIAL_DOMAIN_STATE, two, 'b').selectedId, 'b');
    assert.equal(applyLoadedDomains(INITIAL_DOMAIN_STATE, two, 'gone').selectedId, null);
    assert.equal(applyLoadedDomains(INITIAL_DOMAIN_STATE, [domain('a')], 'a').selectedId, null);
  });

  it('refreshes the screens only when something the user sees changed', () => {
    const first = applyLoadedDomains(INITIAL_DOMAIN_STATE, two, null);
    assert.equal(first.version, 0);
    assert.equal(applyLoadedDomains(first, [...two].reverse(), null).version, 0);
    assert.equal(applyLoadedDomains(first, two, null, true).version, 1);
    assert.equal(applyLoadedDomains(first, [domain('a')], null).version, 1);
  });

  it('leaves a domain the user lost', () => {
    const state = { ...applyLoadedDomains(INITIAL_DOMAIN_STATE, two, null), selectedId: 'b' };
    const next = applyLoadedDomains(state, [domain('a'), domain('c')], 'b');
    assert.equal(next.selectedId, null);
    assert.equal(next.version, 1);
  });
});

describe('defaultDomainId & canWorkInDomain', () => {
  it('asks only when there is a real choice', () => {
    assert.equal(defaultDomainId(two, null), '');
    assert.equal(defaultDomainId(two, 'b'), 'b');
    assert.equal(defaultDomainId([domain('a'), domain('b', { is_active: false })], 'b'), 'a');
  });

  it('allows admins and members', () => {
    const list = [domain('a', { member_ids: ['u1'] })];
    assert.equal(canWorkInDomain(list, { id: 'u1', role: 'sales_rep' }, 'a'), true);
    assert.equal(canWorkInDomain(list, { id: 'u2', role: 'sales_rep' }, 'a'), false);
    assert.equal(canWorkInDomain(list, { id: 'u2', role: 'admin' }, 'a'), true);
    assert.equal(canWorkInDomain(list, { id: 'u2', role: 'sales_rep' }, ''), true);
  });
});
