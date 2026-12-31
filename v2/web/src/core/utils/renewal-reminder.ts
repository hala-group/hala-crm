import type { OrderItem } from '../api/orders.api';
import { company } from './company.ts';
import { formatArabicDate, whatsAppUrl } from './format.ts';

export const DEFAULT_RENEWAL_TEMPLATE =
  'مرحباً {customer_name}، نود تذكيرك بأن خدمة {service_name} تنتهي بتاريخ {expiry_date} (متبقي {remaining_days} يوماً). يسعدنا تواصلك معنا لتجديدها دون انقطاع.';

export function generateRenewalReminderMessage(
  order: Pick<OrderItem, 'customerName' | 'items' | 'expiresAt' | 'remainingDays' | 'orderNumber'>,
  template = company().renewalTemplate,
): string {
  const services = order.items.filter(({ expiresAt }) => expiresAt).map(({ name }) => name);
  const values: Record<string, string> = {
    customer_name: order.customerName,
    service_name: services.join('، '),
    expiry_date: formatArabicDate(order.expiresAt),
    remaining_days: String(Math.max(0, order.remainingDays ?? 0)),
    order_number: order.orderNumber,
  };
  return (template.trim() || DEFAULT_RENEWAL_TEMPLATE).replace(/\{(\w+)\}/g, (text, name: string) => values[name] ?? text);
}

export function openWhatsAppReminder(order: OrderItem): void {
  const url = whatsAppUrl(order.phone, generateRenewalReminderMessage(order));
  if (!url) return;
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) navigator.clipboard?.writeText(url).catch(() => {});
}
