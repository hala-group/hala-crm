import { apiDownloadBlob, apiRequest } from './client';
import { company } from '../utils/company';
import { countryName } from '../utils/countries';
import { formatDateShort } from '../utils/format';
import { ORDER_STATUS_LABELS, renewalOf, type OrderStatus, type RenewalState } from '../utils/orders-display';

export type { OrderStatus };

/** A service sold in an order, as it was at the moment of sale. */
export interface OrderLine {
  id: string;
  serviceId: string;
  name: string;
  recurring: boolean;
  durationMonths: number | null;
  unitPrice: number;
  quantity: number;
  total: number;
  expiresAt: string;
}

export interface OrderPayment {
  id: string;
  amount: number;
  method: string;
  status: 'paid' | 'pending' | 'refunded' | 'failed';
  date: string;
}

export interface OrderExtraItem {
  id: string;
  title: string;
  amount: number;
  category?: string;
  notes?: string;
  createdAt?: string;
}

export interface OrderPersonRef {
  id: string;
  name: string;
  email?: string;
}

export interface BulkImportOrdersResult {
  totalProcessed: number;
  importedCount: number;
  failedCount: number;
  errors: string[];
}

export interface OrderItem {
  id: string;
  domainId: string;
  leadId: string | null;
  orderNumber: string;
  customerId: string;
  customerName: string;
  phone: string;
  email: string;
  city: string;
  /** Two-letter code. */
  country: string;
  address: string;
  location: string;
  status: OrderStatus;
  statusLabel: string;
  currency: string;
  items: OrderLine[];
  /** Names of the services, for lists. */
  servicesLabel: string;
  price: number;
  extraAmount: number;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  payments: OrderPayment[];
  paymentMethod: string;
  paymentProofUrl?: string;
  agentName: string;
  assignedToId?: string;
  fetchedBy?: OrderPersonRef | null;
  closedBy?: OrderPersonRef | null;
  fetchedByUserId?: string | null;
  closedByUserId?: string | null;
  createdAt: string;
  startsAt: string;
  /** End of the first recurring service; empty without one. */
  expiresAt: string;
  remainingDays?: number;
  /** Null when nothing is left to renew: no recurring service, cancelled, or renewed already. */
  renewal: RenewalState;
  renewedById: string | null;
  isHistorical?: boolean;
  historicalOrderDate?: string;
  notes?: string;
  extraItems: OrderExtraItem[];
}

export const PAYMENT_METHOD_OPTIONS = ['نقدي', 'تحويل بنكي', 'بطاقة بنكية', 'محفظة إلكترونية', 'إنستاباي', 'PayPal', 'أخرى'].map(
  (method) => ({ value: method, label: method }),
);

const optional = (value: unknown): string => (value ? String(value) : '');
const cents = (amount: number) => Math.round(amount * 100) / 100;

function mapPersonRef(val: unknown): OrderPersonRef | null {
  if (!val || typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;
  if (!obj.id && !obj.name) return null;
  return {
    id: String(obj.id || ''),
    name: String(obj.name || ''),
    email: obj.email ? String(obj.email) : undefined,
  };
}

function mapBackendOrder(o: Record<string, unknown>): OrderItem {
  const customer = (o.customer as Record<string, unknown> | undefined) || {};
  const assignedUser = (o.assignedUser as Record<string, unknown> | undefined) || {};
  const rows = (key: string) => (Array.isArray(o[key]) ? (o[key] as Record<string, unknown>[]) : []);

  const items: OrderLine[] = rows('items').map((item) => ({
    id: String(item.id),
    serviceId: String(item.service_id),
    name: String(item.name),
    recurring: item.type === 'recurring',
    durationMonths: item.duration_months ? Number(item.duration_months) : null,
    unitPrice: Number(item.unit_price),
    quantity: Number(item.quantity),
    total: Number(item.total),
    expiresAt: optional(item.expires_at),
  }));
  const payments: OrderPayment[] = rows('payments').map((payment) => ({
    id: String(payment.id),
    amount: Number(payment.amount),
    method: optional(payment.payment_method),
    status: payment.status as OrderPayment['status'],
    date: String(payment.payment_date ?? payment.created_at ?? ''),
  }));
  const extraItems: OrderExtraItem[] = rows('extra_items').map((it) => ({
    id: String(it.id || ''),
    title: String(it.title || ''),
    amount: Number(it.amount) || 0,
    category: it.category ? String(it.category) : 'other',
    notes: it.notes ? String(it.notes) : undefined,
    createdAt: optional(it.created_at),
  }));

  const status = o.status as OrderStatus;
  const expiresAt = optional(o.expires_at);
  const renewedById = o.renewed_by_id ? String(o.renewed_by_id) : null;
  const totalAmount = Number(o.total_amount ?? 0);
  const paidAmount = cents(payments.reduce((sum, { amount, status }) => sum + (status === 'paid' ? amount : 0), 0));
  const city = optional(customer.city).trim();
  const country = optional(customer.country);
  const fetchedBy = mapPersonRef(o.fetchedByUser);
  const closedBy = mapPersonRef(o.closedByUser);

  return {
    id: String(o.id || ''),
    domainId: String(o.domain_id || ''),
    leadId: o.lead_id ? String(o.lead_id) : null,
    orderNumber: String(o.order_number || ''),
    customerId: String(o.customer_id || ''),
    customerName: String(customer.name || 'عميل'),
    phone: optional(customer.phone),
    email: optional(customer.email),
    city,
    country,
    address: optional(customer.address),
    location: [city, countryName(country)].filter(Boolean).join('، ') || '—',
    status,
    statusLabel: ORDER_STATUS_LABELS[status] ?? String(status),
    currency: optional(o.currency) || company().currency,
    items,
    servicesLabel: items.map(({ name, quantity }) => (quantity > 1 ? `${name} × ${quantity}` : name)).join('، ') || '—',
    price: Number(o.price || 0),
    extraAmount: Number(o.extra_amount || 0),
    totalAmount,
    paidAmount,
    dueAmount: Math.max(0, cents(totalAmount - paidAmount)),
    payments,
    paymentMethod: optional(o.payment_method) || '—',
    paymentProofUrl: optional(o.payment_proof_url) || undefined,
    agentName: String(assignedUser.name || 'غير محدد'),
    assignedToId: optional(o.assigned_to) || undefined,
    fetchedBy,
    closedBy,
    fetchedByUserId: optional(o.fetched_by_user_id) || null,
    closedByUserId: optional(o.closed_by_user_id) || null,
    // Kept as sent: the screens compare these dates and format them themselves.
    createdAt: String(o.created_at ?? ''),
    startsAt: String(o.starts_at ?? o.created_at ?? ''),
    expiresAt,
    ...renewalOf({ status, expiresAt, renewedById }, company().renewalDays),
    renewedById,
    isHistorical: Boolean(o.is_historical),
    historicalOrderDate: o.historical_order_date ? formatDateShort(o.historical_order_date as string) : undefined,
    notes: o.notes ? String(o.notes) : undefined,
    extraItems,
  };
}

export async function getOrders(): Promise<OrderItem[]> {
  const res = await apiRequest<unknown>('/orders', { method: 'GET' });
  const list = Array.isArray(res)
    ? res
    : Array.isArray((res as { data?: unknown[] })?.data)
      ? (res as { data: unknown[] }).data
      : [];
  return list.map((o) => mapBackendOrder(o as Record<string, unknown>));
}

export async function getOrderById(id: string): Promise<OrderItem> {
  const res = await apiRequest<Record<string, unknown>>(`/orders/${id}`, { method: 'GET' });
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendOrder(payload);
}

export async function createOrder(dto: Record<string, unknown>): Promise<OrderItem> {
  const res = await apiRequest<Record<string, unknown>>('/orders', {
    method: 'POST',
    body: JSON.stringify(dto),
  });
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendOrder(payload);
}

export async function updateOrder(
  id: string,
  dto: Record<string, unknown>,
): Promise<OrderItem> {
  const res = await apiRequest<Record<string, unknown>>(`/orders/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(dto),
  });
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendOrder(payload);
}

export function downloadOrderInvoice(id: string): Promise<Blob> {
  return apiDownloadBlob(`/orders/${id}/invoice`);
}

export async function deleteOrder(id: string): Promise<void> {
  await apiRequest(`/orders/${id}`, { method: 'DELETE' });
}

export async function addOrderExtraItem(
  orderId: string,
  dto: { title: string; amount: number; category?: string; notes?: string },
): Promise<OrderItem> {
  const res = await apiRequest<Record<string, unknown>>(`/orders/${orderId}/extra-items`, {
    method: 'POST',
    body: JSON.stringify(dto),
  });
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendOrder(payload);
}

export async function removeOrderExtraItem(
  orderId: string,
  itemId: string,
): Promise<OrderItem> {
  const res = await apiRequest<Record<string, unknown>>(
    `/orders/${orderId}/extra-items/${itemId}`,
    { method: 'DELETE' },
  );
  const payload = (res?.data as Record<string, unknown>) || res;
  return mapBackendOrder(payload);
}

export async function addOrderPayment(
  orderId: string,
  dto: { amount: number; payment_method: string; notes?: string },
): Promise<void> {
  await apiRequest(`/orders/${orderId}/payments`, { method: 'POST', body: JSON.stringify(dto) });
}

export interface InvoiceSenders {
  mailboxes: { id: string; from_address: string; from_name: string | null }[];
  /** The usual mailbox of the domain. */
  default_id: string | null;
  /** Whether the server itself can send when no mailbox is chosen. */
  has_server: boolean;
}

export const getInvoiceSenders = (orderId: string) => apiRequest<InvoiceSenders>(`/orders/${orderId}/invoice-senders`);

export async function sendOrderInvoiceEmail(
  orderId: string,
  dto?: { recipientEmail?: string; customMessage?: string; mailbox_id?: string; client_id?: string },
): Promise<{ simulated: boolean; message: string }> {
  return apiRequest(`/orders/${orderId}/send-invoice-email`, {
    method: 'POST',
    body: JSON.stringify(dto || {}),
  });
}

export async function uploadOrderProof(
  file: File,
): Promise<{ url: string; filename: string }> {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<{ url: string; filename: string }>('/orders/upload-proof', {
    method: 'POST',
    body: formData,
  });
}

export async function downloadHistoricalOrdersTemplate(): Promise<Blob> {
  return apiDownloadBlob('/orders/historical-template');
}

export async function bulkImportHistoricalOrders(
  file: File,
  domainId?: string,
): Promise<BulkImportOrdersResult> {
  const formData = new FormData();
  if (domainId) formData.append('domain_id', domainId);
  formData.append('file', file);
  return apiRequest<BulkImportOrdersResult>('/orders/bulk-import-historical', {
    method: 'POST',
    body: formData,
  });
}
