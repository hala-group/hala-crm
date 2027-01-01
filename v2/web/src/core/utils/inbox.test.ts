import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeConversationUnreadCount,
  computeTotalInboxUnread,
  isAssignedAs,
  MINE,
  UNASSIGNED,
  isSameSenderAsPrevious,
  sortConversationsByActivity,
  waitingConversations,
} from './inbox.ts';

describe('unread counts & message grouping', () => {
  it('detects consecutive messages from the same sender for 4px vs 12px spacing', () => {
    const msgs = [
      { direction: 'outgoing' as const },
      { direction: 'outgoing' as const },
      { direction: 'incoming' as const },
      { direction: 'outgoing' as const },
      { direction: 'outgoing' as const },
    ];
    assert.equal(isSameSenderAsPrevious(msgs, 0), false);
    assert.equal(isSameSenderAsPrevious(msgs, 1), true);
    assert.equal(isSameSenderAsPrevious(msgs, 2), false);
    assert.equal(isSameSenderAsPrevious(msgs, 3), false);
    assert.equal(isSameSenderAsPrevious(msgs, 4), true);
  });

  it('computes unread counts and activity sorting', () => {
    const readMap = { c1: Date.parse('2026-12-01T10:00:00Z') };
    const convs = [
      {
        id: 'c1',
        lastMessageAt: '2026-12-01T09:00:00Z',
        lastMessageDirection: 'incoming' as const,
      },
      {
        id: 'c2',
        lastMessageAt: '2026-12-02T09:00:00Z',
        lastMessageDirection: 'incoming' as const,
      },
      {
        id: 'c3',
        lastMessageAt: '2026-12-02T11:00:00Z',
        lastMessageDirection: 'outgoing' as const,
      },
    ];
    assert.equal(computeConversationUnreadCount(convs[0], readMap), 0);
    assert.equal(computeConversationUnreadCount(convs[1], readMap), 1);
    assert.equal(computeConversationUnreadCount(convs[2], readMap), 0);
    assert.equal(computeTotalInboxUnread(convs, readMap), 1);

    const sorted = sortConversationsByActivity(convs);
    assert.deepEqual(
      sorted.map((c) => c.id),
      ['c3', 'c2', 'c1'],
    );
  });

  it('filters by the responsible employee', () => {
    const matching = (choice: string) => [null, 'me', 'other'].filter((id) => isAssignedAs(id, choice, 'me'));
    assert.deepEqual(matching('all'), [null, 'me', 'other']);
    assert.deepEqual(matching(MINE), ['me']);
    assert.deepEqual(matching(UNASSIGNED), [null]);
    assert.deepEqual(matching('other'), ['other']);
  });

  it('lists only the conversations that wait for a reply, longest wait first', () => {
    const list = [
      { id: 'late', waitingSince: '2026-12-02T09:00:00Z' },
      { id: 'answered', waitingSince: null },
      { id: 'early', waitingSince: '2026-12-01T09:00:00Z' },
    ];
    assert.deepEqual(waitingConversations(list).map(({ id }) => id), ['early', 'late']);
  });
});
