import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTotalTeamUnread,
  detectComposerTrigger,
  encodeTeamShareToken,
  filterTeamConversations,
  formatRecordingDuration,
  formatTeamFileSize,
  formatTeamMessagePreview,
  getTeamAttachmentKind,
  getTeamRoleLabel,
  isAttachmentPreviewText,
  isSameTeamSenderAsPrevious,
  parseTeamMessageContent,
  sortTeamConversations,
} from './team-chat.ts';

describe('team-chat formatting helpers', () => {
  it('formats roles, file sizes, and durations cleanly', () => {
    assert.equal(getTeamRoleLabel('sales_supervisor'), 'مشرف مبيعات');
    assert.equal(getTeamRoleLabel('tech_support'), 'دعم فني');
    assert.equal(formatTeamFileSize(1536), '1.5 KB');
    assert.equal(formatTeamFileSize(0), '');
    assert.equal(formatTeamFileSize(undefined), '');
    assert.equal(formatRecordingDuration(65), '01:05');
    assert.equal(getTeamAttachmentKind('application/pdf', 'invoice.pdf'), 'pdf');
    assert.equal(getTeamAttachmentKind('', 'report.xlsx'), 'excel');
    assert.equal(formatTeamMessagePreview({ type: 'audio' }), 'رسالة صوتية');
  });
});

describe('team-chat filtering, sorting, unread, and grouping', () => {
  const list = [
    {
      id: 'c1',
      isGroup: false,
      title: null,
      otherUser: { name: 'سارة أحمد', role: 'sales_rep' },
      lastMessageText: 'أهلاً بك',
      lastMessageAt: '2026-12-02T09:00:00Z',
      unreadCount: 0,
    },
    {
      id: 'c2',
      isGroup: true,
      title: 'فريق الدعم الفني',
      otherUser: null,
      lastMessageText: 'تم الحل',
      lastMessageAt: '2026-12-02T11:30:00Z',
      unreadCount: 3,
    },
  ];

  it('sorts by latest activity, computes total unread, and filters by scope/unread/query', () => {
    const sorted = sortTeamConversations(list);
    assert.deepEqual(
      sorted.map((c) => c.id),
      ['c2', 'c1'],
    );
    assert.equal(computeTotalTeamUnread(list), 3);
    assert.equal(
      filterTeamConversations(sorted, { query: '', scope: 'groups', unreadOnly: false }).length,
      1,
    );
    assert.equal(
      filterTeamConversations(sorted, { query: '', scope: 'all', unreadOnly: true })[0].id,
      'c2',
    );
    assert.equal(
      filterTeamConversations(sorted, { query: 'سارة', scope: 'all', unreadOnly: false })[0].id,
      'c1',
    );
  });

  it('groups consecutive messages from the same sender only on the same day', () => {
    const msgs = [
      { senderId: 'u1', createdAt: '2026-12-01T10:00:00Z' },
      { senderId: 'u1', createdAt: '2026-12-01T10:02:00Z' },
      { senderId: 'u1', createdAt: '2026-12-02T10:02:00Z' },
      { senderId: 'u2', createdAt: '2026-12-02T10:05:00Z' },
    ];
    const day = (iso?: string) => (iso ? iso.slice(0, 10) : '');
    assert.equal(isSameTeamSenderAsPrevious(msgs, 1, day), true);
    assert.equal(isSameTeamSenderAsPrevious(msgs, 2, day), false);
    assert.equal(isSameTeamSenderAsPrevious(msgs, 3, day), false);
  });

  it('parses CRM share tokens, detects @/# triggers, and identifies attachment previews', () => {
    const token = encodeTeamShareToken({
      kind: 'order',
      id: 'ord-1',
      title: 'ORD-102',
      subtitle: 'أحمد علي · $120',
      badge: 'نشط',
    });
    const parsed = parseTeamMessageContent(`راجع هذا الطلب\n${token}`);
    assert.equal(parsed.text, 'راجع هذا الطلب');
    assert.equal(parsed.sharedItems.length, 1);
    assert.equal(parsed.sharedItems[0].id, 'ord-1');

    assert.equal(isAttachmentPreviewText('LEEN TEAM.xlsx'), true);
    assert.equal(isAttachmentPreviewText('مرحباً بك'), false);

    assert.deepEqual(detectComposerTrigger('مرحبا @aya', 10), {
      trigger: '@',
      query: 'aya',
      startIndex: 6,
      endIndex: 10,
    });
    assert.deepEqual(detectComposerTrigger('#102', 4), {
      trigger: '#',
      query: '102',
      startIndex: 0,
      endIndex: 4,
    });
  });
});
