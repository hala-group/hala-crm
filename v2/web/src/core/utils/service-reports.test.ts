import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { listFromParam, listToParam, reportPeriod } from './service-reports.ts';

const now = new Date(2026, 0, 15, 13, 30);
const local = (...parts: [number, number, number]) => new Date(...parts).toISOString();

describe('reportPeriod', () => {
  it('starts at midnight of the user and ends now', () => {
    assert.deepEqual(reportPeriod('today', '', '', now), { startDate: local(2026, 0, 15), endDate: now.toISOString() });
    assert.equal(reportPeriod('last_7_days', '', '', now).startDate, local(2026, 0, 9));
    assert.equal(reportPeriod('this_month', '', '', now).startDate, local(2026, 0, 1));
    assert.deepEqual(reportPeriod('all_time', '', '', now), { startDate: undefined, endDate: now.toISOString() });
  });

  it('covers the whole last month, also across a year', () => {
    assert.deepEqual(reportPeriod('last_month', '', '', now), {
      startDate: local(2025, 11, 1),
      endDate: new Date(new Date(2026, 0, 1).getTime() - 1).toISOString(),
    });
  });

  it('includes the last day of a chosen period, but nothing after now', () => {
    assert.deepEqual(reportPeriod('custom', '2026-01-02', '2026-01-03', now), {
      startDate: local(2026, 0, 2),
      endDate: new Date(new Date(2026, 0, 4).getTime() - 1).toISOString(),
    });
    assert.equal(reportPeriod('custom', '2026-01-02', '2026-01-31', now).endDate, now.toISOString());
    assert.equal(reportPeriod('custom', 'x', '', now).startDate, undefined);
  });
});

describe('the open list in the address', () => {
  it('is read back as it was written', () => {
    for (const list of [
      { metric: 'leads', serviceId: 'a1', stage: 'new' },
      { metric: 'leads', serviceId: undefined, stage: 'closed' },
      { metric: 'orders', serviceId: undefined, stage: undefined },
    ] as const)
      assert.deepEqual(listFromParam(listToParam(list)), list);
    assert.equal(listToParam({ metric: 'orders' }), 'orders');
  });

  it('ignores anything else', () => {
    assert.equal(listFromParam(null), null);
    assert.equal(listFromParam('users.1'), null);
  });
});
