import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { countryOfPhone, findCountry, internationalPhone } from '../../common/utils/countries';
import { GeoService } from './geo.service';

describe('countries', () => {
  it('finds a country by code, name or phone number', () => {
    for (const text of ['eg', 'مصر', 'Egypt']) expect(findCountry(text)?.code).toBe('EG');
    expect(findCountry('الامارات')?.code).toBe('AE');
    expect(findCountry('USA')?.code).toBe('US');
    expect(findCountry('Nowhere')).toBeUndefined();
    expect(countryOfPhone('+201001234567')?.code).toBe('EG');
    expect(countryOfPhone('00249912345678')?.code).toBe('SD');
    expect(countryOfPhone('+13135550123')?.code).toBe('US');
    expect(countryOfPhone('123')).toBeUndefined();
  });

  it('completes local numbers with the code of the home country', () => {
    for (const phone of ['01001234567', '1001234567', '٠١٠٠١٢٣٤٥٦٧', '+20 100 123 4567', '00201001234567', '201001234567'])
      expect(internationalPhone(phone, 'EG')).toBe('+201001234567');
    expect(internationalPhone('0501234567', 'SA')).toBe('+966501234567');
    expect(internationalPhone('(313) 555-0123', 'US')).toBe('+13135550123');
  });
});

describe('GeoService', () => {
  const tenants = { findOne: async () => ({ country: 'EG' }) };
  const geo = () => new GeoService(tenants as never);
  const answer = (body: unknown) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body)));

  beforeEach(() => {
    vi.stubEnv('DISABLE_ONLINE_GEOCODING', 'false');
    vi.stubEnv('GOOGLE_MAPS_API_KEY', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reads numbers without a country code as numbers of the company', async () => {
    expect(await geo().phone('t', '0100 123 4567')).toBe('+201001234567');
    expect(await geo().phone('t', '+971501234567')).toBe('+971501234567');
  });

  it('asks a map service once for an address, and adds the country', async () => {
    const request = answer([{ lat: '30.05', lon: '31.24', address: { city: 'القاهرة', country_code: 'eg' } }]);
    const service = geo();
    const input = { address: '1 Tahrir Square', phone: '+201001234567' };
    expect(await service.resolveLocation(input)).toEqual({
      resolved: true, city: 'القاهرة', country: 'EG', timezone: 'Africa/Cairo', lat: 30.05, lng: 31.24,
    });
    await service.resolveLocation(input);
    expect(request).toHaveBeenCalledOnce();
    expect(new URL(String(request.mock.calls[0][0])).searchParams.get('q')).toBe('1 Tahrir Square, Egypt');
  });

  it('falls back to the middle of the country when the address is unknown or the service fails', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    expect(await geo().resolveLocation({ city: 'Somewhere', country: 'SA' })).toMatchObject({
      resolved: true, city: 'Somewhere', country: 'SA', lat: 24, lng: 45,
    });
    expect(request).toHaveBeenCalledOnce();
    expect(await geo().resolveLocation({ city: 'Somewhere', allowOnlineGeocode: false })).toMatchObject({ resolved: false });
    expect(request).toHaveBeenCalledOnce();
  });

  it('keeps given coordinates', async () => {
    const request = answer([]);
    expect(await geo().resolveLocation({ lat: 30, lng: 31, phone: '+201001234567' })).toMatchObject({
      lat: 30, lng: 31, country: 'EG',
    });
    expect(request).not.toHaveBeenCalled();
  });
});
