import type { OrderItem } from '../api/orders.api';
import { formatArabicDate, formatArabicUnit, formatMoney, whatsAppUrl } from './format.ts';

export type OrderStatus = 'new' | 'in_progress' | 'completed' | 'cancelled';
export type RenewalState = 'active' | 'expiring' | 'expired' | null;
export type BadgeIcon = 'check' | 'clock' | 'x';

export interface OrderBadge {
  tone: 'positive' | 'warning' | 'critical' | 'info' | 'neutral';
  icon: BadgeIcon;
  label: string;
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'جديد',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

export const ORDER_STATUS_OPTIONS = (Object.keys(ORDER_STATUS_LABELS) as OrderStatus[]).map((value) => ({
  value,
  label: ORDER_STATUS_LABELS[value],
}));

const DAY = 24 * 60 * 60 * 1000;
const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Whether the services of an order still run, and for how many days. */
export function renewalOf(
  { status, expiresAt, renewedById }: { status: OrderStatus; expiresAt: string; renewedById: string | null },
  reminderDays: number,
  now = new Date(),
): { renewal: RenewalState; remainingDays?: number } {
  const end = expiresAt ? new Date(expiresAt) : null;
  if (!end || Number.isNaN(end.getTime()) || status === 'cancelled') return { renewal: null };
  const remainingDays = Math.round((dayStart(end) - dayStart(now)) / DAY);
  if (renewedById) return { renewal: null, remainingDays };
  if (end.getTime() < now.getTime()) return { renewal: 'expired', remainingDays };
  return { renewal: end.getTime() <= now.getTime() + reminderDays * DAY ? 'expiring' : 'active', remainingDays };
}

/** Orders whose services end soon or have ended, and were not renewed. */
export const needsRenewal = ({ renewal }: Pick<OrderItem, 'renewal'>): boolean =>
  renewal === 'expiring' || renewal === 'expired';

const arPluralRules = new Intl.PluralRules('ar');

export function formatMonths(months: number): string {
  if (months === 1) return 'شهر';
  if (months === 2) return 'شهران';
  return arPluralRules.select(months) === 'few' ? `${months} أشهر` : `${months} شهراً`;
}

export function getOrderStatusBadge({ status }: Pick<OrderItem, 'status'>): OrderBadge {
  const label = ORDER_STATUS_LABELS[status] ?? status;
  if (status === 'completed') return { tone: 'positive', icon: 'check', label };
  if (status === 'cancelled') return { tone: 'neutral', icon: 'x', label };
  return { tone: status === 'new' ? 'info' : 'warning', icon: 'clock', label };
}

/** How long the recurring services still last; null when there is nothing to renew. */
export function getRenewalBadge({ renewal, remainingDays = 0 }: Pick<OrderItem, 'renewal' | 'remainingDays'>): OrderBadge | null {
  if (!renewal) return null;
  if (renewal === 'expired') {
    const label = remainingDays >= 0 ? 'انتهت اليوم' : `انتهت منذ ${formatArabicUnit('day', -remainingDays)}`;
    return { tone: 'critical', icon: 'x', label };
  }
  const label = remainingDays <= 0 ? 'تنتهي اليوم' : `متبقي ${formatArabicUnit('day', remainingDays)}`;
  return renewal === 'expiring' ? { tone: 'warning', icon: 'clock', label } : { tone: 'positive', icon: 'check', label };
}

/** Share of the time between start and end that has passed, from 0 to 100. */
export function elapsedPercent(startsAt: string, expiresAt: string, now = new Date()): number {
  const [start, end] = [new Date(startsAt).getTime(), new Date(expiresAt).getTime()];
  if (!(end > start)) return 100;
  return Math.min(100, Math.max(0, Math.round(((now.getTime() - start) / (end - start)) * 100)));
}

export function getPaymentBadge({ status, totalAmount, paidAmount, dueAmount }: Pick<OrderItem, 'status' | 'totalAmount' | 'paidAmount' | 'dueAmount'>): OrderBadge | null {
  if (status === 'cancelled') return null;
  if (dueAmount === 0) return totalAmount > 0 ? { tone: 'positive', icon: 'check', label: 'مدفوع' } : null;
  return paidAmount > 0
    ? { tone: 'warning', icon: 'clock', label: 'مدفوع جزئياً' }
    : { tone: 'critical', icon: 'x', label: 'غير مدفوع' };
}

export function buildOrderWhatsAppUrl(
  order: Pick<OrderItem, 'phone' | 'customerName' | 'servicesLabel' | 'orderNumber'>,
): string | null {
  return whatsAppUrl(
    order.phone,
    `مرحباً ${order.customerName}، نتواصل معك بخصوص طلبك رقم ${order.orderNumber} (${order.servicesLabel}).`,
  );
}

export interface OrderTimelineEntry {
  id: string;
  title: string;
  actor: string;
  dateText: string;
  timestampMs: number;
}

/** What has happened to an order so far, newest first. */
export function buildOrderTimelineEntries(order: OrderItem, now = new Date()): OrderTimelineEntry[] {
  const agent = order.agentName.trim();
  const events: Array<Pick<OrderTimelineEntry, 'id' | 'title' | 'actor'> & { date: string }> = [
    {
      id: 'created',
      title: order.isHistorical ? 'تم تسجيل طلب سابق' : 'تم إنشاء الطلب',
      actor: (order.fetchedBy?.name || agent).trim(),
      date: order.createdAt,
    },
    ...order.payments
      .filter(({ status }) => status === 'paid')
      .map(({ id, amount, method, date }) => ({
        id: `payment-${id}`,
        title: `دفعة ${formatMoney(amount, false, order.currency)}`,
        actor: method,
        date,
      })),
    ...order.extraItems.map(({ id, title, createdAt }) => ({
      id: `extra-${id}`,
      title: `إضافة بند: ${title}`,
      actor: agent,
      date: createdAt || order.createdAt,
    })),
  ];
  return events
    .map(({ date, ...event }) => ({ ...event, dateText: formatArabicDate(date), timestampMs: Date.parse(date) || 0 }))
    .filter(({ timestampMs }) => timestampMs > 0 && timestampMs <= now.getTime())
    // Entries of the same moment: the order itself comes first, so last in the list.
    .sort((a, b) => b.timestampMs - a.timestampMs || Number(a.id === 'created') - Number(b.id === 'created'));
}

/** What each service brought in, the highest first. */
export function salesByService(orders: Pick<OrderItem, 'items'>[]) {
  const services = new Map<string, { serviceId: string; name: string; quantity: number; revenue: number }>();
  for (const { serviceId, name, quantity, total } of orders.flatMap(({ items }) => items)) {
    const service = services.get(serviceId) ?? { serviceId, name, quantity: 0, revenue: 0 };
    service.quantity += quantity;
    service.revenue += total;
    services.set(serviceId, service);
  }
  return [...services.values()].sort((a, b) => b.revenue - a.revenue);
}
