import { apiRequest } from './client';
import { company } from '../utils/company';
import type { OrderStatus } from '../utils/orders-display';
import { mapStatusOf, type MapSubscriberPin } from '../utils/subscribers-map';

export async function getSubscribersMapPins(): Promise<MapSubscriberPin[]> {
  const res = await apiRequest<unknown>('/customers/map-pins', { method: 'GET' });
  const list = Array.isArray(res)
    ? res
    : Array.isArray((res as { data?: unknown[] })?.data)
      ? (res as { data: unknown[] }).data
      : [];

  return list
    .map((raw) => {
      const p = (raw || {}) as Record<string, unknown>;
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      return {
        id: String(p.id || ''),
        name: String(p.name || 'عميل'),
        status: mapStatusOf(
          { status: p.status as OrderStatus, expiresAt: p.expires_at ? String(p.expires_at) : '', renewed: Boolean(p.renewed) },
          company().renewalDays,
        ),
        city: p.city ? String(p.city) : '',
        country: p.country ? String(p.country) : '',
        address: p.address ? String(p.address) : '',
        phone: p.phone ? String(p.phone) : '',
        coordinates: { lat, lng },
        total_amount: p.total_amount == null ? null : Number(p.total_amount),
        currency: p.currency ? String(p.currency) : company().currency,
        services: Array.isArray(p.services) ? p.services.map(String) : [],
        order_number: p.order_number ? String(p.order_number) : null,
        order_id: p.order_id ? String(p.order_id) : null,
        expires_at: p.expires_at ? String(p.expires_at) : null,
      } as MapSubscriberPin;
    })
    .filter((pin): pin is MapSubscriberPin => pin !== null);
}
