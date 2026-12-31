import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OrderItem } from '../api/orders.api';
import {
  buildOrderTimelineEntries,
  buildOrderWhatsAppUrl,
  elapsedPercent,
  formatMonths,
  getOrderStatusBadge,
  getPaymentBadge,
  getRenewalBadge,
  needsRenewal,
  renewalOf,
  salesByService,
} from './orders-display.ts';
import { generateRenewalReminderMessage } from './renewal-reminder.ts';

const line = { recurring: false, durationMonths: null, unitPrice: 100, quantity: 1, total: 100, expiresAt: '' };
const order = {
  customerName: 'سارة',
  phone: '+201001234567',
  orderNumber: 'ORD-1',
  servicesLabel: 'تصميم موقع، استضافة',
  currency: 'EGP',
  status: 'new',
  agentName: 'أحمد',
  createdAt: '2026-12-01T10:00:00Z',
  expiresAt: '2026-12-20T10:00:00Z',
  remainingDays: 5,
  items: [
    { ...line, id: '1', serviceId: 'a', name: 'تصميم موقع' },
    { ...line, id: '2', serviceId: 'b', name: 'استضافة', recurring: true, durationMonths: 12, expiresAt: '2026-12-20T10:00:00Z' },
  ],
  payments: [
    { id: 'p1', amount: 50, method: 'نقدي', status: 'paid', date: '2026-12-01T10:00:00Z' },
    { id: 'p2', amount: 50, method: 'نقدي', status: 'pending', date: '2026-12-02T10:00:00Z' },
  ],
  extraItems: [{ id: 'x', title: 'توصيل', amount: 20, createdAt: '2026-12-03T10:00:00Z' }],
} as unknown as OrderItem;

describe('orders on screen', () => {
  const now = new Date(2026, 11, 10, 12);
  const day = (count: number) => new Date(2026, 11, 10 + count, 12).toISOString();
  const state = (expiresAt: string, other = {}) =>
    renewalOf({ status: 'completed', expiresAt, renewedById: null, ...other }, 30, now);

  it('asks for a renewal only of recurring services that were not renewed or cancelled', () => {
    assert.deepEqual(state(day(60)), { renewal: 'active', remainingDays: 60 });
    assert.deepEqual(state(day(3)), { renewal: 'expiring', remainingDays: 3 });
    assert.deepEqual(state(day(-2)), { renewal: 'expired', remainingDays: -2 });
    assert.equal(state('').renewal, null);
    assert.equal(state(day(3), { status: 'cancelled' }).renewal, null);
    assert.equal(state(day(3), { renewedById: 'next' }).renewal, null);
    assert.equal(needsRenewal(state(day(-2))), true);
    assert.equal(needsRenewal(state(day(60))), false);
  });

  it('names states, spans and what is left', () => {
    assert.equal(getOrderStatusBadge({ status: 'in_progress' }).label, 'قيد التنفيذ');
    assert.equal(getRenewalBadge(state(day(3)))?.label, 'متبقي 3 أيام');
    assert.equal(getRenewalBadge(state(day(-2)))?.label, 'انتهت منذ يومين');
    assert.equal(getRenewalBadge(state('')), null);
    assert.deepEqual([1, 2, 6, 12].map(formatMonths), ['شهر', 'شهران', '6 أشهر', '12 شهراً']);
    assert.equal(elapsedPercent(day(-5), day(5), now), 50);
    assert.equal(elapsedPercent(day(-5), day(-1), now), 100);
  });

  it('says what was paid', () => {
    const paid = (paidAmount: number, status = 'new') =>
      getPaymentBadge({ status, totalAmount: 100, paidAmount, dueAmount: 100 - paidAmount } as OrderItem)?.label;
    assert.deepEqual([paid(100), paid(40), paid(0), paid(0, 'cancelled')], ['مدفوع', 'مدفوع جزئياً', 'غير مدفوع', undefined]);
  });

  it('tells what happened, newest first, without money that was not collected', () => {
    assert.deepEqual(
      buildOrderTimelineEntries(order, now).map(({ title }) => title),
      ['إضافة بند: توصيل', 'دفعة 50.00 EGP', 'تم إنشاء الطلب'],
    );
  });

  it('writes to the customer about the order and its renewal', () => {
    const url = buildOrderWhatsAppUrl(order)!;
    assert.match(url, /^https:\/\/wa\.me\/201001234567\?text=/);
    assert.match(decodeURIComponent(url), /ORD-1 \(تصميم موقع، استضافة\)/);
    assert.equal(buildOrderWhatsAppUrl({ ...order, phone: 'lid:5' }), null);
    const message = generateRenewalReminderMessage(order, '{customer_name}: {service_name} {remaining_days} {other}');
    assert.equal(message, 'سارة: استضافة 5 {other}');
  });

  it('adds up what each service sold', () => {
    assert.deepEqual(salesByService([order, { items: [{ ...order.items[1], quantity: 3, total: 300 }] }]), [
      { serviceId: 'b', name: 'استضافة', quantity: 4, revenue: 400 },
      { serviceId: 'a', name: 'تصميم موقع', quantity: 1, revenue: 100 },
    ]);
  });
});
