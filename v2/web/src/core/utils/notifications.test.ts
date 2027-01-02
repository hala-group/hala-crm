import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatArabicUnit, formatRelativeArabic } from './format.ts';
import {
  groupNotifications,
  mapRawNotification,
  stripEmojis,
} from './notifications.ts';

describe('Arabic Intl pluralization', () => {
  it('formats days with proper Arabic singular/dual/few/many forms and Western digits', () => {
    assert.equal(formatArabicUnit('day', 1), 'يوم');
    assert.equal(formatArabicUnit('day', 2), 'يومين');
    assert.equal(formatArabicUnit('day', 3), '3 أيام');
    assert.equal(formatArabicUnit('day', 5), '5 أيام');
    assert.deepEqual([1, 2, 3, 11].map((n) => formatArabicUnit('number', n)), ['رقم واحد', 'رقمين', '3 أرقام', '11 رقم']);
    assert.deepEqual([1, 2, 3, 11, 100].map((n) => formatArabicUnit('conversation', n)), [
      'محادثة واحدة', 'محادثتان', '3 محادثات', '11 محادثة', '100 محادثة',
    ]);
    assert.equal(formatArabicUnit('day', 11), '11 يوماً');
  });

  it('formats hours and minutes cleanly', () => {
    assert.equal(formatArabicUnit('hour', 1), 'ساعة');
    assert.equal(formatArabicUnit('hour', 2), 'ساعتين');
    assert.equal(formatArabicUnit('hour', 5), '5 ساعات');
    assert.equal(formatArabicUnit('minute', 2), 'دقيقتين');
    assert.equal(formatArabicUnit('minute', 7), '7 دقائق');
  });

  it('formats relative dates properly without "2 يوم" grammar errors', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    assert.equal(formatRelativeArabic('2026-12-02T11:58:00Z', now), 'منذ دقيقتين');
    assert.equal(formatRelativeArabic('2026-12-01T12:00:00Z', now), 'أمس');
    assert.equal(formatRelativeArabic('2026-11-30T12:00:00Z', now), 'منذ يومين');
    assert.equal(formatRelativeArabic('2026-11-27T12:00:00Z', now), 'منذ 5 أيام');
  });
});

describe('mapRawNotification', () => {
  it('strips emojis, highlights client name, formats phone, and fixes pluralization', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const item = mapRawNotification(
      {
        id: 'n1',
        title: '⏰ موعد متابعة العميل SAHAR',
        message: 'لديك موعد متابعة مستحق مع العميل SAHAR (+15551234567) متأخرة 2 يوم',
        category: 'followup',
        status: 'unread',
        created_at: '2026-11-30T10:00:00Z',
        reference_type: 'lead',
        reference_id: 'lead-42',
      },
      now,
    );

    assert.equal(stripEmojis(item.title), item.title);
    assert.equal(item.title, 'متابعة SAHAR');
    assert.equal(item.phoneFormatted, '+1 (555) 123-4567');
    assert.equal(item.phoneRaw, '+15551234567');
    assert.equal(item.secondaryText, 'متأخرة يومين');
    assert.equal(item.timeLabel, 'منذ يومين');
    assert.equal(item.isActionable, true);
    assert.equal(item.isOverdueFollowup, true);
    assert.equal(item.targetUrl, '/leads?leadId=lead-42');
  });

  it('does not take an order number or a date for a phone number', () => {
    const renewal = (extra: string) => mapRawNotification({
      id: 'n3',
      title: 'تنبيه عاجل: خدمة مها شريف تنتهي غداً',
      description: `تنتهي (استضافة موقع) في الطلب ORD-20261231-578579 غداً بتاريخ 2027-01-10. ${extra}`,
      category: 'expiry',
      reference_type: 'order',
      reference_id: 'order-1',
    });
    const item = renewal('يرجى التواصل مع العميل للتجديد.');
    assert.equal(item.phoneRaw, null);
    assert.equal(item.phoneFormatted, null);
    assert.match(item.secondaryText, /ORD-20261231-578579/);
    assert.equal(item.targetUrl, '/orders/order-1');
    assert.equal(renewal('الهاتف: +905000000123').phoneRaw, '+905000000123');
  });

  it('marks system notifications as non-actionable for bell badge filtering', () => {
    const item = mapRawNotification({
      id: 'n2',
      title: 'تحديث النظام',
      message: 'تمت إضافة ميزة جديدة',
      category: 'system',
      status: 'unread',
      created_at: '2026-12-02T10:00:00Z',
    });

    assert.equal(item.isActionable, false);
  });
});

describe('groupNotifications', () => {
  it('groups by date and collapses 3+ overdue followups in the same period', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const items = [1, 2, 3, 4].map((idx) =>
      mapRawNotification(
        {
          id: `f-${idx}`,
          title: `⏰ موعد متابعة العميل عميل ${idx}`,
          message: `متابعة متأخرة ${idx + 1} يوم`,
          category: 'followup',
          status: 'unread',
          created_at: '2026-12-02T09:00:00Z',
        },
        now,
      ),
    );

    const sections = groupNotifications(items);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].label, 'اليوم');
    assert.equal(sections[0].rows.length, 1);
    assert.equal(sections[0].rows[0].kind, 'cluster');
    if (sections[0].rows[0].kind === 'cluster') {
      assert.equal(sections[0].rows[0].summaryTitle, '4 متابعات متأخرة');
      assert.equal(sections[0].rows[0].items.length, 4);
    }
  });

  it('opens the leads page for a new batch of numbers', () => {
    const item = mapRawNotification({
      id: 'b-1',
      title: 'أرقام جديدة',
      category: 'tasks',
      reference_type: 'lead_batch',
      reference_id: 'list-1',
      created_at: '2026-12-30T09:00:00Z',
    });
    assert.equal(item.targetUrl, '/leads');
  });

  it('opens the conversation that an employee became responsible for', () => {
    const item = mapRawNotification({
      id: 'c-1',
      title: 'أُسندت إليك محادثة: لينا',
      category: 'messages',
      reference_type: 'conversation',
      reference_id: 'talk-1',
      created_at: '2027-01-01T09:00:00Z',
    });
    assert.equal(item.targetUrl, '/inbox?conversationId=talk-1');
  });

  it('shows the whole notice about an absent employee and opens the team', () => {
    const item = mapRawNotification({
      id: 'a-1',
      title: 'موظف منقطع: عبدالرحمن أحمد',
      description: 'آخر ظهور الساعة 10:00 أثناء الدوام',
      category: 'system',
      reference_type: 'absence',
      reference_id: 'user-1',
      created_at: '2026-12-31T09:00:00Z',
    });
    assert.equal(item.targetUrl, '/settings?tab=team');
    assert.equal(item.title, 'موظف منقطع: عبدالرحمن أحمد');
    assert.equal(item.isActionable, true);
    assert.equal(item.secondaryText, 'آخر ظهور الساعة 10:00 أثناء الدوام');
  });

  it('opens the devices for a request, and nothing else for the answer to it', () => {
    const target = (reference_type: string) =>
      mapRawNotification({ id: 'd-1', title: 'جهاز', category: 'system', reference_type, reference_id: 'device-1' }).targetUrl;
    assert.equal(target('device_request'), '/settings?tab=devices');
    assert.equal(target('user_device'), '/notifications');
  });
});
