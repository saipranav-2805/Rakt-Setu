import path from 'path';
import { fileURLToPath } from 'url';
import mongoose, { PipelineStage } from 'mongoose';
import { Donor } from '../models/Donor.js';
import { User } from '../models/User.js';
import { NotificationModel } from '../models/Notification.js';
import { COOLDOWN_CONFIG } from '../config/cooldown.js';
import { BloodGroup, Gender } from '../types/index.js';

const TOTAL_DONORS = 100_000;
const BATCH_SIZE = 5_000;
const SEED_BATCH_ID = 'bench-100k';
const WARMUP_QUERIES = 10;
const TIMED_ITERATIONS_PER_RADIUS = 25; // 25 x 4 wave radii = 100 timed iterations across wave radii
const WAVE_RADII_KM = [5, 15, 30, 50] as const;

const HUBS = [
  { city: 'Hyderabad', lat: 17.385, lng: 78.486, pincode: '500001' },
  { city: 'Bengaluru', lat: 12.971, lng: 77.594, pincode: '560001' },
  { city: 'Delhi', lat: 28.613, lng: 77.209, pincode: '110001' },
  { city: 'Mumbai', lat: 19.076, lng: 72.877, pincode: '400001' }
] as const;

const BLOOD_GROUPS: BloodGroup[] = [
  'O+',
  'O+',
  'O+',
  'B+',
  'B+',
  'A+',
  'A+',
  'AB+',
  'O-',
  'A-',
  'B-',
  'AB-'
];
const GENDERS: Gender[] = ['male', 'male', 'female', 'female', 'other'];
const COMPATIBLE_O_POS: BloodGroup[] = ['O-', 'O+'];

interface LatencyStats {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  avgMs: number;
  avgReturned: number;
}

interface ExplainSummary {
  radiusKm: number;
  stage: string | null;
  indexName: string | null;
  executionTimeMillis: number | null;
  totalKeysExamined: number | null;
  totalDocsExamined: number | null;
  nReturned: number | null;
}

export function resolveBenchmarkUri(): string {
  const explicit = process.env.MONGODB_BENCHMARK_URI?.trim();
  if (explicit) {
    return explicit;
  }

  const probe = `${process.env.MONGODB_TEST_URI || ''} ${process.env.MONGODB_URI || ''}`;
  if (probe.includes('mongo:27017')) {
    return 'mongodb://mongo:27017/raktsetu_benchmark';
  }

  return 'mongodb://localhost:27017/raktsetu_benchmark';
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return Number(sorted[idx].toFixed(2));
}

function computeStats(latenciesMs: number[], returnedCounts: number[]): LatencyStats {
  const sorted = [...latenciesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const totalReturned = returnedCounts.reduce((acc, v) => acc + v, 0);

  return {
    count: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    avgMs: Number((sum / Math.max(1, sorted.length)).toFixed(2)),
    avgReturned: Number((totalReturned / Math.max(1, returnedCounts.length)).toFixed(1))
  };
}

function buildMatchingPipeline(
  hub: { lat: number; lng: number },
  radiusKm: number,
  compatibleGroups: BloodGroup[]
): PipelineStage[] {
  const now = new Date();
  const maxDob = new Date(
    now.getFullYear() - COOLDOWN_CONFIG.MIN_DONOR_AGE,
    now.getMonth(),
    now.getDate()
  );
  const minDob = new Date(
    now.getFullYear() - COOLDOWN_CONFIG.MAX_DONOR_AGE,
    now.getMonth(),
    now.getDate()
  );

  return [
    {
      $geoNear: {
        near: { type: 'Point', coordinates: [hub.lng, hub.lat] },
        distanceField: 'distanceMeters',
        maxDistance: radiusKm * 1000,
        spherical: true,
        query: {
          bloodGroup: { $in: compatibleGroups },
          availability: 'available',
          nextEligibleAt: { $lte: now },
          'consent.contact': true,
          'consent.whatsapp': true,
          dob: { $gte: minDob, $lte: maxDob },
          $or: [
            { weightKg: { $exists: false } },
            { weightKg: { $gte: COOLDOWN_CONFIG.MIN_WEIGHT_KG } }
          ]
        }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: 'userId',
        foreignField: '_id',
        as: 'user'
      }
    },
    { $unwind: '$user' },
    {
      $match: {
        'user.status': 'active'
      }
    }
  ];
}

function findNodeWithKey(obj: unknown, predicate: (rec: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findNodeWithKey(item, predicate);
      if (found) return found;
    }
    return null;
  }

  const rec = obj as Record<string, unknown>;
  if (predicate(rec)) {
    return rec;
  }

  for (const val of Object.values(rec)) {
    const found = findNodeWithKey(val, predicate);
    if (found) return found;
  }

  return null;
}

function extractExplainSummary(rawExplain: Record<string, unknown>, radiusKm: number): ExplainSummary {
  const execStatsNode = findNodeWithKey(
    rawExplain,
    (rec) =>
      typeof rec.executionTimeMillis === 'number' &&
      typeof rec.totalKeysExamined === 'number' &&
      typeof rec.totalDocsExamined === 'number' &&
      typeof rec.nReturned === 'number'
  );

  const geoStageNode = findNodeWithKey(
    rawExplain,
    (rec) => rec.stage === 'GEO_NEAR_2DSPHERE'
  );

  const indexStageNode = findNodeWithKey(
    rawExplain,
    (rec) => typeof rec.indexName === 'string' && rec.indexName.includes('location')
  );

  const anyIndexNode = findNodeWithKey(
    rawExplain,
    (rec) => typeof rec.indexName === 'string'
  );

  return {
    radiusKm,
    stage: (geoStageNode?.stage as string | undefined) || null,
    indexName:
      (geoStageNode?.indexName as string | undefined) ||
      (indexStageNode?.indexName as string | undefined) ||
      (anyIndexNode?.indexName as string | undefined) ||
      null,
    executionTimeMillis:
      typeof execStatsNode?.executionTimeMillis === 'number'
        ? execStatsNode.executionTimeMillis
        : null,
    totalKeysExamined:
      typeof execStatsNode?.totalKeysExamined === 'number'
        ? execStatsNode.totalKeysExamined
        : null,
    totalDocsExamined:
      typeof execStatsNode?.totalDocsExamined === 'number'
        ? execStatsNode.totalDocsExamined
        : null,
    nReturned:
      typeof execStatsNode?.nReturned === 'number' ? execStatsNode.nReturned : null
  };
}

async function dropCollectionsIfExist(names: string[]): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;

  const existing = await db.listCollections().toArray();
  const existingNames = new Set(existing.map((c) => c.name));

  for (const name of names) {
    if (existingNames.has(name)) {
      await db.dropCollection(name);
    }
  }
}

async function seedBenchmarkDonors(): Promise<number> {
  const start = performance.now();
  const now = new Date();
  const eligibleDate = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

  let seeded = 0;

  for (let offset = 0; offset < TOTAL_DONORS; offset += BATCH_SIZE) {
    const count = Math.min(BATCH_SIZE, TOTAL_DONORS - offset);
    const userDocs = new Array(count);
    const donorDocs = new Array(count);

    for (let i = 0; i < count; i++) {
      const idx = offset + i + 1;
      const hubIndex = (idx - 1) % HUBS.length;
      const hubSeq = Math.floor((idx - 1) / HUBS.length);
      const hub = HUBS[hubIndex];
      // Deterministic pseudo-random spread (~+-25 km around each hub)
      const angle = ((idx * 137.508) % 360) * (Math.PI / 180);
      const radiusDeg = 0.01 + (((idx * 73) % 1000) / 1000) * 0.22;
      const latOffset = Math.sin(angle) * radiusDeg;
      const lngOffset = Math.cos(angle) * radiusDeg;

      const userId = new mongoose.Types.ObjectId();
      const phone = `+910000${String(idx).padStart(6, '0')}`;
      const bg = BLOOD_GROUPS[hubSeq % BLOOD_GROUPS.length];
      const gender = GENDERS[hubSeq % GENDERS.length];
      const ageYears = 19 + (hubSeq % 42);
      const dob = new Date(now.getTime() - ageYears * 365.25 * 24 * 3600 * 1000);

      userDocs[i] = {
        _id: userId,
        phone,
        name: `Benchmark Donor ${idx}`,
        role: 'donor',
        status: 'active',
        trustScore: 90 + (idx % 11)
      };

      donorDocs[i] = {
        userId,
        bloodGroup: bg,
        gender,
        dob,
        weightKg: 52 + (idx % 32),
        location: {
          type: 'Point',
          coordinates: [hub.lng + lngOffset, hub.lat + latOffset]
        },
        city: hub.city,
        pincode: hub.pincode,
        maxTravelKm: 50,
        nextEligibleAt: eligibleDate,
        availability: 'available',
        isSeeded: true,
        whatsappVerified: false,
        seedBatchId: SEED_BATCH_ID,
        consent: { contact: true, whatsapp: true, version: '1.0', at: now },
        stats: {
          notified: idx % 8,
          accepted: idx % 4,
          declined: idx % 2,
          noResponse: idx % 2,
          donated: idx % 3
        },
        responseScore: Number((0.65 + ((idx % 35) / 100)).toFixed(2))
      };
    }

    await User.insertMany(userDocs, { ordered: false });
    await Donor.insertMany(donorDocs, { ordered: false });
    seeded += count;

    if (seeded % 25_000 === 0 || seeded === TOTAL_DONORS) {
      console.log(`[Benchmark] Seeded ${seeded.toLocaleString()}/${TOTAL_DONORS.toLocaleString()} donors...`);
    }
  }

  return Number((performance.now() - start).toFixed(2));
}

export async function runMatchingBenchmark(keepDb = false): Promise<void> {
  const uri = resolveBenchmarkUri();
  const parsedDbName = uri.split('/').pop()?.split('?')[0] || '';
  if (!parsedDbName.includes('benchmark')) {
    throw new Error(
      `Refusing to run benchmark on non-benchmark database "${parsedDbName}" (${uri}). Use a *_benchmark DB.`
    );
  }

  console.log(`[Benchmark] Connecting to ${uri}`);
  await mongoose.connect(uri);

  try {
    console.log('[Benchmark] Dropping old benchmark collections (donors, users, notifications)...');
    await dropCollectionsIfExist(['donors', 'users', 'notifications']);

    console.log('[Benchmark] Syncing indexes...');
    await Promise.all([
      Donor.syncIndexes(),
      User.syncIndexes(),
      NotificationModel.syncIndexes()
    ]);

    const donorIndexes = await Donor.collection.indexes();
    console.log(
      `[Benchmark] Donor indexes ready: ${donorIndexes.map((idx) => idx.name).join(', ')}`
    );

    const seedDurationMs = await seedBenchmarkDonors();
    const donorCount = await Donor.countDocuments({ seedBatchId: SEED_BATCH_ID });
    console.log(
      `[Benchmark] Seeded ${donorCount.toLocaleString()} donors in ${seedDurationMs} ms (${(seedDurationMs / 1000).toFixed(2)} s)`
    );

    // Warm-up queries
    console.log(`[Benchmark] Running ${WARMUP_QUERIES} warm-up queries...`);
    for (let w = 0; w < WARMUP_QUERIES; w++) {
      const hub = HUBS[w % HUBS.length];
      const radiusKm = WAVE_RADII_KM[w % WAVE_RADII_KM.length];
      const pipeline = buildMatchingPipeline(hub, radiusKm, COMPATIBLE_O_POS);
      await Donor.aggregate(pipeline).exec();
    }

    // Timed iterations across wave radii
    const perRadiusLatencies = new Map<number, number[]>();
    const perRadiusReturned = new Map<number, number[]>();
    const allLatencies: number[] = [];
    const allReturned: number[] = [];

    for (const radiusKm of WAVE_RADII_KM) {
      perRadiusLatencies.set(radiusKm, []);
      perRadiusReturned.set(radiusKm, []);
    }

    const totalIterations = TIMED_ITERATIONS_PER_RADIUS * WAVE_RADII_KM.length;
    console.log(
      `[Benchmark] Running ${totalIterations} timed iterations (${TIMED_ITERATIONS_PER_RADIUS} per wave radius: ${WAVE_RADII_KM.join('km, ')}km)...`
    );

    for (let iter = 0; iter < TIMED_ITERATIONS_PER_RADIUS; iter++) {
      for (const radiusKm of WAVE_RADII_KM) {
        const hub = HUBS[(iter + radiusKm) % HUBS.length];
        const pipeline = buildMatchingPipeline(hub, radiusKm, COMPATIBLE_O_POS);

        const t0 = performance.now();
        const docs = await Donor.aggregate(pipeline).exec();
        const elapsedMs = performance.now() - t0;

        perRadiusLatencies.get(radiusKm)!.push(elapsedMs);
        perRadiusReturned.get(radiusKm)!.push(docs.length);
        allLatencies.push(elapsedMs);
        allReturned.push(docs.length);
      }
    }

    console.log('\n[Benchmark] === Latency Results (100,000 Donors, $geoNear + Eligibility + $lookup) ===');
    for (const radiusKm of WAVE_RADII_KM) {
      const stats = computeStats(
        perRadiusLatencies.get(radiusKm)!,
        perRadiusReturned.get(radiusKm)!
      );
      console.log(
        `  Wave Radius ${String(radiusKm).padStart(2, ' ')} km | n=${stats.count} | avgReturned=${stats.avgReturned} | min=${stats.minMs}ms | p50=${stats.p50Ms}ms | p95=${stats.p95Ms}ms | p99=${stats.p99Ms}ms | max=${stats.maxMs}ms`
      );
    }

    const overall = computeStats(allLatencies, allReturned);
    console.log(
      `  OVERALL (${overall.count} queries) | avgReturned=${overall.avgReturned} | min=${overall.minMs}ms | p50=${overall.p50Ms}ms | p95=${overall.p95Ms}ms | p99=${overall.p99Ms}ms | max=${overall.maxMs}ms`
    );

    // Explain executionStats on 15 km and 50 km queries (Hyderabad hub)
    console.log('\n[Benchmark] === MongoDB explain("executionStats") ===');
    for (const explainRadius of [15, 50] as const) {
      const pipeline = buildMatchingPipeline(HUBS[0], explainRadius, COMPATIBLE_O_POS);
      const rawExplain = (await Donor.collection
        .aggregate(pipeline)
        .explain('executionStats')) as Record<string, unknown>;
      const summary = extractExplainSummary(rawExplain, explainRadius);
      console.log(
        `  Explain (${explainRadius} km, Hyderabad): stage=${summary.stage}, indexName=${summary.indexName}, executionTimeMillis=${summary.executionTimeMillis}, totalKeysExamined=${summary.totalKeysExamined}, totalDocsExamined=${summary.totalDocsExamined}, nReturned=${summary.nReturned}`
      );
    }
  } finally {
    if (!keepDb && mongoose.connection.readyState === 1 && mongoose.connection.db) {
      console.log(`\n[Benchmark] Dropping temporary database "${mongoose.connection.db.databaseName}"...`);
      await mongoose.connection.db.dropDatabase();
    } else if (keepDb) {
      console.log('\n[Benchmark] --keep passed: retaining benchmark database.');
    }

    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}

function isMainScript(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

if (isMainScript(import.meta.url)) {
  const keepDb = process.argv.includes('--keep');
  runMatchingBenchmark(keepDb)
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Benchmark Error]', err);
      process.exit(1);
    });
}
