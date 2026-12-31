import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ActivityMonitor, formatPresenceLabel } from './presence.ts';

describe('presence', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  it('tells who is connected, who is connected without moving, and who is not', () => {
    const online = (minutes: number) =>
      formatPresenceLabel({ is_online: true, last_seen_at: ago(0), last_active_at: ago(minutes) }, now);
    assert.deepEqual(online(4), { isOnline: true, text: 'متصل الآن' });
    assert.deepEqual(online(12), { isOnline: true, isIdle: true, text: 'متصل بلا حركة منذ 12 د' });
    assert.equal(online(130).text, 'متصل بلا حركة منذ 2 س');
    assert.equal(formatPresenceLabel({ is_online: true, last_active_at: null }, now).text, 'متصل الآن');
    assert.deepEqual(formatPresenceLabel({ last_seen_at: ago(7) }, now), { isOnline: false, text: 'آخر ظهور منذ 7 د' });
    assert.equal(formatPresenceLabel({ last_seen_at: null }, now).text, 'لم يسجل دخولاً بعد');
  });

  it('reports use once, and a return after a pause at once', () => {
    const activity = new ActivityMonitor();
    const start = Date.now();
    assert.deepEqual([activity.take(), activity.take()], [true, false]);
    assert.equal(activity.mark(start + 30_000), false);
    assert.equal(activity.take(), true);
    assert.equal(activity.mark(start + 120_000), true);
    activity.take();
    activity.restore();
    assert.equal(activity.take(), true);
  });
});
