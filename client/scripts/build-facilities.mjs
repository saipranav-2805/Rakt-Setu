// Builds the offline hospital and blood bank map used by "Hospitals near me".
//
// Downloads every hospital and blood bank in India from OpenStreetMap (Overpass API) and writes
// them as small 1°×1° tiles under public/facilities/, so the browser can load the few tiles
// around a person straight from the CDN, without waiting for the API server or a map service.
//
// Run: node scripts/build-facilities.mjs   (data © OpenStreetMap contributors, ODbL)
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'facilities');
const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter'
];
const QUERY = `[out:json][timeout:900];
area["ISO3166-1"="IN"][admin_level=2]->.in;
(
  nwr["amenity"="hospital"](area.in);
  nwr["healthcare"="hospital"](area.in);
  nwr["healthcare"="blood_donation"](area.in);
  nwr["healthcare"="blood_bank"](area.in);
  nwr["amenity"="blood_bank"](area.in);
);
out center tags;`;

async function download() {
  for (let round = 0; round < 3; round++) {
    for (const url of MIRRORS) {
      try {
        console.log(`Querying ${url}`);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'RaktSetu-build/1.0' },
          body: `data=${encodeURIComponent(QUERY)}`,
          signal: AbortSignal.timeout(20 * 60 * 1000)
        });
        const text = await res.text();
        if (!res.ok || !text.trimStart().startsWith('{')) {
          console.warn(`  failed: HTTP ${res.status} ${text.slice(0, 120)}`);
          continue;
        }
        const json = JSON.parse(text);
        if (Array.isArray(json.elements) && json.elements.length > 1000) return json.elements;
        console.warn(`  too few elements: ${json.elements?.length}`);
      } catch (err) {
        console.warn(`  failed: ${err.message}`);
      }
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
  throw new Error('Every Overpass mirror failed');
}

const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

const elements = await download();
const tiles = new Map();
const seen = new Set();
let kept = 0;
for (const el of elements) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const t = el.tags ?? {};
  const name = clean(t.name || t['name:en']);
  if (lat === undefined || lng === undefined || !name) continue;
  if (/\b(closed|demolished|abandoned)\b/i.test(name) || t['disused:amenity'] || t.disused === 'yes') continue;
  const isBank =
    t.healthcare === 'blood_donation' || t.healthcare === 'blood_bank' || t.amenity === 'blood_bank' || /blood\s*bank/i.test(name);
  const address =
    clean(t['addr:full']) ||
    [t['addr:housenumber'], t['addr:street'], t['addr:suburb'] || t['addr:neighbourhood'], t['addr:city'] || t['addr:district']]
      .map(clean)
      .filter(Boolean)
      .join(', ');
  const la = Number(lat.toFixed(5));
  const ln = Number(lng.toFixed(5));
  // The same place is often mapped twice (a point and a building outline).
  const dedupe = `${name.toLowerCase()}|${la.toFixed(3)}|${ln.toFixed(3)}`;
  if (seen.has(dedupe)) continue;
  seen.add(dedupe);
  const key = `${Math.floor(la)}_${Math.floor(ln)}`;
  if (!tiles.has(key)) tiles.set(key, []);
  tiles.get(key).push([la, ln, name, address, isBank ? 1 : 0]);
  kept++;
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const index = {};
for (const [key, rows] of tiles) {
  await writeFile(join(OUT, `${key}.json`), JSON.stringify(rows));
  index[key] = rows.length;
}
await writeFile(
  join(OUT, 'index.json'),
  JSON.stringify({ source: 'OpenStreetMap contributors (ODbL)', generatedAt: new Date().toISOString(), count: kept, tiles: index })
);
console.log(`Wrote ${kept} places in ${tiles.size} tiles from ${elements.length} elements`);
