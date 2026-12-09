import { logger } from '../../utils/logger.js';

export interface ReverseGeocodeResult {
  city: string;
  pincode: string;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { at: number; value: ReverseGeocodeResult }>();

/**
 * Turns coordinates into a city and a six-digit pincode with OpenStreetMap's Nominatim service.
 * Returns null when the lookup fails or the place has no usable address, so callers can leave
 * the fields for the person to fill in.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<ReverseGeocodeResult | null> {
  const key = `${lat.toFixed(3)}:${lng.toFixed(3)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&addressdetails=1&lat=${lat}&lon=${lng}`;
    const res = await fetch(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'RaktSetu-portfolio/1.0 (https://github.com/saipranav-2805/Rakt-Setu)'
      },
      signal: AbortSignal.timeout(6_000)
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { address?: Record<string, string> };
    const a = data.address ?? {};
    const city = (a.city || a.town || a.village || a.municipality || a.county || a.state_district || '').trim();
    const pincode = String(a.postcode ?? '').replace(/\s/g, '');
    if (!city || !/^\d{6}$/.test(pincode)) {
      // A city alone is still useful; the pincode stays blank.
      return city ? { city, pincode: /^\d{6}$/.test(pincode) ? pincode : '' } : null;
    }
    const value = { city, pincode };
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value as string);
    return value;
  } catch (err: any) {
    logger.warn('[geo] reverse lookup failed', { err: err?.message });
    return null;
  }
}
