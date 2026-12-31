import { countryName, findCountry } from './countries.ts';
import { matchesPhone, normalizeSearchText } from './format.ts';
import { renewalOf, type OrderStatus } from './orders-display.ts';

export type SubscriberMapStatus = 'active' | 'expired' | 'pending';

export interface MapCoordinates {
  lat: number;
  lng: number;
}

export interface MapSubscriberPin {
  id: string;
  name: string;
  status: SubscriberMapStatus;
  city: string;
  /** Two-letter code. */
  country: string;
  address: string;
  phone: string;
  coordinates: MapCoordinates;
  total_amount: number | null;
  currency: string;
  services: string[];
  order_number: string | null;
  order_id: string | null;
  expires_at: string | null;
}

export interface MapFilterState {
  searchCustomer: string;
  country: string;
  status: SubscriberMapStatus | 'all';
  city: string;
}

/** Where to look when a country is chosen. */
export function countryViewport(code: string): { lat: number; lng: number; zoom: number } | null {
  const country = findCountry(code);
  return country ? { lat: country.lat, lng: country.lng, zoom: 5 } : null;
}

/** By the last order of the customer and how long its services still last. */
export function mapStatusOf(
  order: { status: OrderStatus; expiresAt: string; renewed: boolean },
  reminderDays: number,
  now = new Date(),
): SubscriberMapStatus {
  if (order.status === 'cancelled') return 'expired';
  const { renewal } = renewalOf({ ...order, renewedById: order.renewed ? 'renewed' : null }, reminderDays, now);
  return renewal === 'expired' ? 'expired' : renewal === 'expiring' ? 'pending' : 'active';
}

export function getMapStatusLabel(status: SubscriberMapStatus): string {
  switch (status) {
    case 'active':
      return 'طلب قائم';
    case 'pending':
      return 'تنتهي قريباً';
    case 'expired':
      return 'منتهي أو ملغي';
    default:
      return status;
  }
}

export function filterMapPins(
  pins: MapSubscriberPin[],
  filters: MapFilterState,
): MapSubscriberPin[] {
  const custQ = normalizeSearchText(filters.searchCustomer);
  const status = filters.status || 'all';
  const city = filters.city || 'all';

  return pins.filter((sub) => {
    const matchesCustomer =
      !custQ ||
      normalizeSearchText(sub.name).includes(custQ) ||
      matchesPhone(sub.phone, filters.searchCustomer) ||
      normalizeSearchText(sub.order_number).includes(custQ);

    const matchesCountry = filters.country === 'all' || sub.country === filters.country;
    const matchesStatus = status === 'all' || sub.status === status;
    const matchesCity = city === 'all' || sub.city === city;

    return matchesCustomer && matchesCountry && matchesStatus && matchesCity;
  });
}

export function extractMapCountryOptions(pins: MapSubscriberPin[]): Array<{ value: string; label: string }> {
  const counts = new Map<string, number>();
  for (const { country } of pins) if (country) counts.set(country, (counts.get(country) ?? 0) + 1);
  const countries = [...counts].sort((a, b) => b[1] - a[1]);
  return [
    { value: 'all', label: 'كل الدول' },
    ...countries.map(([code, count]) => ({ value: code, label: `${countryName(code)} (${count})` })),
  ];
}

export function extractMapCityOptions(pins: MapSubscriberPin[]): Array<{ value: string; label: string }> {
  const counts = new Map<string, number>();
  for (const p of pins) {
    const city = (p.city || '').trim();
    if (!city) continue;
    counts.set(city, (counts.get(city) || 0) + 1);
  }

  const cities = Array.from(counts.keys()).sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
  return [
    { value: 'all', label: 'كل المدن' },
    ...cities.map((c) => ({ value: c, label: `${c} (${counts.get(c)})` })),
  ];
}

export function countActiveDrawerFilters(filters: MapFilterState): number {
  let count = 0;
  if (filters.status !== 'all') count++;
  if (filters.city !== 'all') count++;
  return count;
}

export function formatSubscriberLocation(pin: Pick<MapSubscriberPin, 'city' | 'country' | 'address'>): string {
  const place = [pin.city, countryName(pin.country)].filter(Boolean).join('، ');
  if (place && pin.address && !pin.address.toLowerCase().includes((pin.city || '').toLowerCase())) {
    return `${pin.address} · ${place}`;
  }
  return pin.address || place || 'الموقع غير محدد';
}
