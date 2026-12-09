import type { NearbyFacility } from './api';

/**
 * Hospitals and blood banks near a point, from the OpenStreetMap snapshot shipped with the site
 * (public/facilities, built by scripts/build-facilities.mjs). The data is split into 1°×1° tiles,
 * so a search loads only the one to four small files around the person, straight from the CDN.
 * Nothing here waits for the API server or a live map service.
 */

type Row = [lat: number, lng: number, name: string, address: string, isBloodBank: 0 | 1];
interface TileIndex {
  generatedAt: string;
  count: number;
  tiles: Record<string, number>;
}

let indexPromise: Promise<TileIndex> | null = null;
const tileCache = new Map<string, Promise<Row[]>>();

function fetchJson<T>(path: string): Promise<T> {
  return fetch(path).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<T>;
  });
}

/** Start loading the tile list early (for example when the hospital step opens). */
export function preloadFacilityIndex(): Promise<TileIndex> {
  if (!indexPromise) {
    indexPromise = fetchJson<TileIndex>('/facilities/index.json').catch((err) => {
      indexPromise = null; // let a later attempt retry
      throw err;
    });
  }
  return indexPromise;
}

function loadTile(key: string): Promise<Row[]> {
  let p = tileCache.get(key);
  if (!p) {
    p = fetchJson<Row[]>(`/facilities/${key}.json`).catch((err) => {
      tileCache.delete(key);
      throw err;
    });
    tileCache.set(key, p);
  }
  return p;
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

async function searchWithin(lat: number, lng: number, radiusKm: number, index: TileIndex): Promise<NearbyFacility[]> {
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.max(Math.cos((lat * Math.PI) / 180), 0.2));
  const keys: string[] = [];
  for (let la = Math.floor(lat - dLat); la <= Math.floor(lat + dLat); la++) {
    for (let ln = Math.floor(lng - dLng); ln <= Math.floor(lng + dLng); ln++) {
      const key = `${la}_${ln}`;
      if (index.tiles[key]) keys.push(key);
    }
  }
  const tiles = await Promise.all(keys.map((k) => loadTile(k).then((rows) => ({ k, rows }))));
  const found: NearbyFacility[] = [];
  for (const { k, rows } of tiles) {
    rows.forEach(([fLat, fLng, name, address, bank], i) => {
      const d = distanceKm(lat, lng, fLat, fLng);
      if (d > radiusKm) return;
      found.push({
        id: `${k}:${i}`,
        name,
        address,
        type: bank ? 'blood_bank' : 'hospital',
        lat: fLat,
        lng: fLng,
        distanceKm: Number(d.toFixed(1))
      });
    });
  }
  return found.sort((a, b) => a.distanceKm - b.distanceKm);
}

/**
 * Nearest places within 10 km; widens to 25 km when fewer than three are that close (smaller
 * towns). Returns at most `limit` places, closest first.
 */
export async function findNearbyFacilities(lat: number, lng: number, limit = 15): Promise<NearbyFacility[]> {
  const index = await preloadFacilityIndex();
  let found = await searchWithin(lat, lng, 10, index);
  if (found.length < 3) found = await searchWithin(lat, lng, 25, index);
  return found.slice(0, limit);
}
