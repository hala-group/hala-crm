import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getFollowUpBadge, isLeadStale } from './followup-badge.ts';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe('getFollowUpBadge', () => {
  it('returns null when follow-up is missing or lead is closed/converted', () => {
    assert.equal(getFollowUpBadge(null, { now: NOW }), null);
    assert.equal(getFollowUpBadge(undefined, { now: NOW }), null);
    assert.equal(
      getFollowUpBadge(new Date(NOW.getTime() - DAY), { now: NOW, stage: 'converted' }),
      null
    );
    assert.equal(
      getFollowUpBadge(new Date(NOW.getTime() - DAY), { now: NOW, stage: 'closed' }),
      null
    );
  });

  it('handles 0 minutes overdue as warning (<24h)', () => {
    const res = getFollowUpBadge(NOW, { now: NOW });
    assert.ok(res);
    assert.equal(res.severity, 'warning');
    assert.equal(res.tone, 'warning');
    assert.equal(res.label, 'مستحق الآن');
    assert.ok(res.tooltip.includes('موعد المتابعة'));
  });

  it('handles 59 minutes overdue as warning with Intl Arabic unit', () => {
    const target = new Date(NOW.getTime() - 59 * MIN);
    const res = getFollowUpBadge(target, { now: NOW });
    assert.ok(res);
    assert.equal(res.severity, 'warning');
    assert.equal(res.tone, 'warning');
    assert.equal(res.label, 'متأخر 59 دقيقة');
  });

  it('handles 23 hours overdue as warning (<24h boundary)', () => {
    const target = new Date(NOW.getTime() - 23 * HOUR);
    const res = getFollowUpBadge(target, { now: NOW });
    assert.ok(res);
    assert.equal(res.severity, 'warning');
    assert.equal(res.tone, 'warning');
    assert.equal(res.label, 'متأخر 23 ساعة');
  });

  it('handles 24 hours (1 day) overdue as danger (1-3 days)', () => {
    const target = new Date(NOW.getTime() - 24 * HOUR);
    const res = getFollowUpBadge(target, { now: NOW });
    assert.ok(res);
    assert.equal(res.severity, 'danger');
    assert.equal(res.tone, 'critical');
    assert.equal(res.label, 'متأخر يوم');
  });

  it('handles exactly 3 days overdue as danger (upper boundary of 1-3 days)', () => {
    const target = new Date(NOW.getTime() - 3 * DAY);
    const res = getFollowUpBadge(target, { now: NOW });
    assert.ok(res);
    assert.equal(res.severity, 'danger');
    assert.equal(res.tone, 'critical');
    assert.equal(res.label, 'متأخر 3 أيام');
  });

  it('handles >3 days overdue as solid critical with distinct phrasing', () => {
    const justOver3Days = new Date(NOW.getTime() - (3 * DAY + MIN));
    const res1 = getFollowUpBadge(justOver3Days, { now: NOW });
    assert.ok(res1);
    assert.equal(res1.severity, 'critical');
    assert.equal(res1.tone, 'critical-solid');
    assert.ok(res1.label.startsWith('تأخر حرج'));

    const twentyNineDays = new Date(NOW.getTime() - 29 * DAY);
    const res2 = getFollowUpBadge(twentyNineDays, { now: NOW });
    assert.ok(res2);
    assert.equal(res2.severity, 'critical');
    assert.equal(res2.tone, 'critical-solid');
    assert.equal(res2.label, 'تأخر حرج · 29 يومًا');
  });

  it('handles upcoming follow-ups as neutral', () => {
    const laterToday = new Date(NOW.getTime() + 2 * HOUR);
    const resToday = getFollowUpBadge(laterToday, { now: NOW });
    assert.ok(resToday);
    assert.equal(resToday.severity, 'upcoming');
    assert.equal(resToday.tone, 'neutral');
    assert.ok(resToday.label.startsWith('موعد '));

    const tomorrow = new Date(NOW.getTime() + DAY);
    const resTomorrow = getFollowUpBadge(tomorrow, { now: NOW });
    assert.ok(resTomorrow);
    assert.equal(resTomorrow.severity, 'upcoming');
    assert.equal(resTomorrow.tone, 'neutral');
    assert.equal(resTomorrow.label, 'غدًا');
  });
});

describe('isLeadStale', () => {
  it('returns false at or below 14 days overdue and true above 14 days', () => {
    const exactly14Days = new Date(NOW.getTime() - 14 * DAY);
    assert.equal(isLeadStale(exactly14Days, { now: NOW, stage: 'interested' }), false);

    const over14Days = new Date(NOW.getTime() - (14 * DAY + MIN));
    assert.equal(isLeadStale(over14Days, { now: NOW, stage: 'interested' }), true);
    assert.equal(isLeadStale(over14Days, { now: NOW, stage: 'converted' }), false);
    assert.equal(isLeadStale(over14Days, { now: NOW, stage: 'closed' }), false);
  });
});
