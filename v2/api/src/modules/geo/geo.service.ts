import { Injectable, Logger } from '@nestjs/common';
import { countryOfPhone, englishName, findCountry, internationalPhone } from '../../common/utils/countries';
import { InjectRepository, Repository } from '../../database';
import { Tenant } from '../tenants/entities/tenant.entity';

export interface Location {
  /** False when nothing is known about the place, not even the country. */
  resolved: boolean;
  city: string | null;
  /** Two-letter code. */
  country: string | null;
  timezone: string | null;
  lat: number | null;
  lng: number | null;
}

export interface LocationInput {
  address?: string | null;
  city?: string | null;
  /** Code or name. */
  country?: string | null;
  phone?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** False to use only what is known without asking a map service. */
  allowOnlineGeocode?: boolean;
}

interface Place {
  lat: number;
  lng: number;
  city: string | null;
  country: string | null;
}

/** Text that stands for "no value" in older records. */
const known = (text?: string | null) => (text && !['غير محدد', 'Unknown'].includes(text.trim()) ? text.trim() : '');

/** Where customers are: from the address with a map service, or from the country of their phone number. */
@Injectable()
export class GeoService {
  private readonly logger = new Logger(GeoService.name);
  private readonly cache = new Map<string, Place | null>();
  private lastNominatimRequestAt = 0;

  constructor(@InjectRepository(Tenant) private readonly tenants: Repository<Tenant>) {}

  /** A phone number with its country code. Without one, it is a number of the company's country. */
  async phone(tenantId: string, phone: string): Promise<string> {
    if (/^\s*(\+|00)/.test(phone)) return internationalPhone(phone);
    const tenant = await this.tenants.findOne({ where: { id: tenantId } });
    return internationalPhone(phone, tenant?.country);
  }

  async resolveLocation(input: LocationInput): Promise<Location> {
    const country = findCountry(input.country) ?? countryOfPhone(input.phone);
    const city = known(input.city);
    const at = (lat: number, lng: number, place?: Place): Location => {
      const found = country ?? findCountry(place?.country);
      return {
        resolved: true,
        city: city || place?.city || null,
        country: found?.code ?? null,
        timezone: found?.timezone ?? null,
        lat,
        lng,
      };
    };
    if (Number.isFinite(input.lat ?? NaN) && Number.isFinite(input.lng ?? NaN))
      return at(Number(input.lat), Number(input.lng));

    const address = known(input.address);
    if (input.allowOnlineGeocode !== false && (address || city)) {
      const place = await this.geocode([address, address.includes(city) ? '' : city, country && englishName(country)]);
      if (place) return at(place.lat, place.lng, place);
    }
    if (country) return at(country.lat, country.lng);
    return { resolved: false, city: city || null, country: null, timezone: null, lat: null, lng: null };
  }

  private async geocode(parts: Array<string | undefined>): Promise<Place | null> {
    const query = parts.filter(Boolean).join(', ');
    if (query.length < 3 || process.env.DISABLE_ONLINE_GEOCODING === 'true') return null;
    const key = query.toLowerCase();
    if (!this.cache.has(key)) {
      const googleKey = process.env.GOOGLE_MAPS_API_KEY?.trim();
      const place = (googleKey && (await this.google(query, googleKey))) || (await this.nominatim(query));
      this.cache.set(key, place);
    }
    return this.cache.get(key) ?? null;
  }

  private async google(address: string, key: string): Promise<Place | null> {
    const answer = await this.fetchJson<{
      results?: Array<{
        geometry?: { location?: { lat?: number; lng?: number } };
        address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
      }>;
    }>(`https://maps.googleapis.com/maps/api/geocode/json?${new URLSearchParams({ address, key })}`);
    const first = answer?.results?.[0];
    const { lat, lng } = first?.geometry?.location ?? {};
    if (lat == null || lng == null) return null;
    const part = (type: string) => first?.address_components?.find(({ types }) => types.includes(type));
    return { lat, lng, city: part('locality')?.long_name ?? null, country: part('country')?.short_name ?? null };
  }

  private async nominatim(q: string): Promise<Place | null> {
    // The service allows one request a second.
    const wait = this.lastNominatimRequestAt + 1050 - Date.now();
    this.lastNominatimRequestAt = Date.now() + Math.max(0, wait);
    if (wait > 0 && process.env.NODE_ENV !== 'test') await new Promise((resolve) => setTimeout(resolve, wait));

    const params = new URLSearchParams({ q, format: 'jsonv2', limit: '1', addressdetails: '1' });
    const found = await this.fetchJson<Array<{ lat?: string; lon?: string; address?: Record<string, string> }>>(
      `https://nominatim.openstreetmap.org/search?${params}`,
      { 'User-Agent': 'HalaCRM/2.0', 'Accept-Language': 'ar,en' },
    );
    const first = found?.[0];
    const lat = Number.parseFloat(first?.lat ?? '');
    const lng = Number.parseFloat(first?.lon ?? '');
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const { city, town, village, municipality, county, country_code } = first?.address ?? {};
    return {
      lat, lng,
      city: city ?? town ?? village ?? municipality ?? county ?? null,
      country: country_code?.toUpperCase() ?? null,
    };
  }

  private async fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T | null> {
    try {
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(3500) });
      return response.ok ? ((await response.json()) as T) : null;
    } catch {
      // The address belongs to a customer, so it is not logged.
      this.logger.warn('Looking up an address failed');
      return null;
    }
  }
}
