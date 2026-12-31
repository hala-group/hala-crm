import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  countActiveDrawerFilters,
  extractMapCityOptions,
  extractMapCountryOptions,
  filterMapPins,
  formatSubscriberLocation,
  mapStatusOf,
  type MapSubscriberPin,
} from './subscribers-map.ts';

function makePin(overrides: Partial<MapSubscriberPin>): MapSubscriberPin {
  return {
    id: 'p1',
    name: 'علي حسن',
    status: 'active',
    city: 'الجيزة',
    country: 'EG',
    address: 'شارع الهرم, الجيزة',
    phone: '+201001234567',
    coordinates: { lat: 30.01, lng: 31.2 },
    total_amount: 120,
    currency: 'EGP',
    services: ['تصميم موقع'],
    order_number: 'ORD-1001',
    order_id: 'ord-1',
    expires_at: null,
    ...overrides,
  };
}

describe('subscribers-map helpers', () => {
  it('tells from the last order whether a customer needs a renewal', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const of = (order: object) =>
      mapStatusOf({ status: 'completed', expiresAt: '', renewed: false, ...order }, 30, now);
    assert.equal(of({}), 'active');
    assert.equal(of({ expiresAt: '2027-06-01T10:00:00Z' }), 'active');
    assert.equal(of({ expiresAt: '2026-12-10T10:00:00Z' }), 'pending');
    assert.equal(of({ expiresAt: '2026-11-10T10:00:00Z' }), 'expired');
    assert.equal(of({ expiresAt: '2026-11-10T10:00:00Z', renewed: true }), 'active');
    assert.equal(of({ status: 'cancelled' }), 'expired');
  });

  it('filters pins by area/address, customer/phone/order, state, status, and city', () => {
    const pins = [
      makePin({ id: '1', name: 'علي حسن', city: 'الجيزة', country: 'EG', status: 'active' }),
      makePin({
        id: '2',
        name: 'سارة علي',
        city: 'الرياض',
        country: 'SA',
        address: 'طريق الملك فهد, الرياض',
        phone: '+966501234567',
        order_number: 'ORD-2022',
        status: 'expired',
      }),
    ];

    assert.equal(
      filterMapPins(pins, {
        searchCustomer: '0501234567',
        country: 'all',
        status: 'all',
        city: 'all',
      })[0].id,
      '2',
    );

    assert.equal(
      filterMapPins(pins, {
        searchCustomer: '',
        country: 'EG',
        status: 'active',
        city: 'الجيزة',
      }).length,
      1,
    );
  });

  it('extracts dynamic state/city dropdown options and formats locations', () => {
    const pins = [
      makePin({ id: '1', city: 'الجيزة', country: 'EG' }),
      makePin({ id: '2', city: 'الجيزة', country: 'EG' }),
      makePin({ id: '3', city: 'الرياض', country: 'SA' }),
    ];

    const states = extractMapCountryOptions(pins);
    assert.equal(states[0].value, 'all');
    assert.deepEqual(states[1], { value: 'EG', label: 'مصر (2)' });

    const cities = extractMapCityOptions(pins);
    assert.equal(cities[1].value, 'الجيزة');
    assert.equal(cities[1].label, 'الجيزة (2)');

    assert.equal(
      countActiveDrawerFilters({
        searchCustomer: '',
        country: 'EG',
        status: 'expired',
        city: 'الرياض',
      }),
      2,
    );

    assert.equal(
      formatSubscriberLocation({ city: 'الجيزة', country: 'EG', address: 'شارع الهرم' }),
      'شارع الهرم · الجيزة، مصر',
    );
  });
});
