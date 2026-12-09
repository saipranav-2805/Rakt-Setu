import { logger } from '../../utils/logger.js';

export interface Facility {
  id: string;
  name: string;
  type: 'hospital' | 'blood_bank';
  address: string;
  lat: number;
  lng: number;
  distanceKm: number;
}

// Public Overpass servers are volunteer-run and fail often, so try several in order.
const OVERPASS_URLS = process.env.OVERPASS_URL?.trim()
  ? [process.env.OVERPASS_URL.trim()]
  : [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass.private.coffee/api/interpreter'
    ];
const CACHE_TTL_MS = 30 * 60 * 1000;
const cache = new Map<string, { at: number; items: Facility[] }>();

export class FacilitiesUnavailableError extends Error {
  constructor(message = 'Facility lookup is temporarily unavailable') {
    super(message);
    this.name = 'FacilitiesUnavailableError';
    Object.setPrototypeOf(this, FacilitiesUnavailableError.prototype);
  }
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export function parseOverpass(elements: OverpassElement[], lat: number, lng: number): Facility[] {
  const items: Facility[] = [];
  for (const el of elements) {
    const elLat = el.lat ?? el.center?.lat;
    const elLng = el.lon ?? el.center?.lon;
    const name = el.tags?.name?.trim();
    if (elLat === undefined || elLng === undefined || !name) continue;
    const isBank =
      el.tags?.amenity === 'blood_donation' || el.tags?.healthcare === 'blood_donation';
    const t = el.tags ?? {};
    const address =
      t['addr:full']?.trim() ||
      [t['addr:housenumber'], t['addr:street'], t['addr:suburb'], t['addr:city']]
        .filter(Boolean)
        .join(', ') ||
      `Near ${elLat.toFixed(4)}, ${elLng.toFixed(4)}`;
    items.push({
      id: `${el.type}/${el.id}`,
      name,
      address,
      type: isBank ? 'blood_bank' : 'hospital',
      lat: elLat,
      lng: elLng,
      distanceKm: Number(distanceKm(lat, lng, elLat, elLng).toFixed(1))
    });
  }
  return items.sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Real hospitals and blood donation points from OpenStreetMap (Overpass API). Results are cached
 * for ten minutes per ~1 km cell so the free public endpoint is not hammered.
 */
export async function findNearbyFacilities(
  lat: number,
  lng: number,
  radiusKm = 10,
  limit = 15
): Promise<Facility[]> {
  const radiusM = Math.round(Math.min(Math.max(radiusKm, 1), 25) * 1000);
  const key = `${lat.toFixed(2)}:${lng.toFixed(2)}:${radiusM}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.items.slice(0, limit);

  const query = `[out:json][timeout:15];(
node["amenity"="hospital"](around:${radiusM},${lat},${lng});
way["amenity"="hospital"](around:${radiusM},${lat},${lng});
node["healthcare"="blood_donation"](around:${radiusM},${lat},${lng});
way["healthcare"="blood_donation"](around:${radiusM},${lat},${lng});
);out center 60;`;

  try {
    let json: { elements?: OverpassElement[] } | undefined;
    // The public servers are volunteer-run and often busy. Try every mirror, then once more after a
    // short pause before giving up.
    for (let round = 0; round < 2 && !json; round++) {
      if (round > 0) await new Promise((r) => setTimeout(r, 1200));
      for (const url of OVERPASS_URLS) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              accept: 'application/json',
              'user-agent': 'RaktSetu-portfolio/1.0 (https://github.com/saipranav-2805/Rakt-Setu)'
            },
            body: `data=${encodeURIComponent(query)}`,
            signal: AbortSignal.timeout(8_000)
          });
          const text = await res.text();
          // A busy server answers 200 with an XML error page, so check the body, not just the status.
          if (!res.ok || !text.trimStart().startsWith('{')) {
            logger.warn('[facilities] Overpass mirror failed', { host: new URL(url).host, status: res.status });
            continue;
          }
          const parsed = JSON.parse(text) as { elements?: OverpassElement[]; remark?: string };
          if (!Array.isArray(parsed.elements)) {
            logger.warn('[facilities] Overpass mirror returned no elements', { host: new URL(url).host, remark: parsed.remark });
            continue;
          }
          json = parsed;
          break;
        } catch (mirrorErr: any) {
          logger.warn('[facilities] Overpass mirror failed', {
            host: new URL(url).host,
            error: mirrorErr?.message ?? 'request failed'
          });
        }
      }
    }
    if (!json) throw new FacilitiesUnavailableError();
    const items = parseOverpass(json.elements ?? [], lat, lng);
    cache.set(key, { at: Date.now(), items });
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return items.slice(0, limit);
  } catch (err: any) {
    logger.warn('[facilities] Overpass lookup failed', { err: err?.message });
    if (hit) return hit.items.slice(0, limit);
    throw err instanceof FacilitiesUnavailableError ? err : new FacilitiesUnavailableError();
  }
}

export function clearFacilitiesCache(): void {
  cache.clear();
}
