import crypto from 'node:crypto';
import { logger } from '../../utils/logger.js';
import jwt from 'jsonwebtoken';
import { customAlphabet } from 'nanoid';
import { Types } from 'mongoose';
import { env } from '../../config/env.js';
import { User } from '../../models/User.js';
import { Donor, IDonor } from '../../models/Donor.js';
import { RequestModel, IRequest } from '../../models/Request.js';
import { NotificationModel } from '../../models/Notification.js';
import { Acceptance } from '../../models/Acceptance.js';
import { AuditEvent } from '../../models/AuditEvent.js';
import { BloodGroup, Gender } from '../../types/index.js';
import { getCompatibleBloodGroups } from '../../constants/bloodCompatibility.js';
import { WAVE_SCHEDULE } from '../../constants/waves.js';
import { appendAuditEvent, verifyAuditChain } from '../audit/hashChain.js';
import { sseManager } from '../sse/sseManager.js';
import { rankCandidates, DonorRankingInput } from '../matching/ranking.js';
import { acceptRequestForDonor, declineRequestForDonor } from '../acceptance/acceptService.js';
import { scheduleRequestExpiry, triggerWave } from '../waveService.js';
import { maskPhone } from '../../utils/phone.js';
import { TERMINAL_STATES } from '../../constants/requestStates.js';

export const DEMO_SESSION_TTL_SECONDS = 1800; // 30 minutes
const DEMO_DATA_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEMO_SEED_BATCH_ID = 'demo-tour-cohort';
export const APOLLO_JUBILEE_HILLS_COORDS: [number, number] = [78.411, 17.432];

const generateDemoCodeSuffix = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 6);

export type DemoScenarioKey = 'standard' | 'rare-blood' | 'mass-casualty';

export interface DemoScenarioDefinition {
  key: DemoScenarioKey;
  title: string;
  summary: string;
  patient: { age: number; gender: 'male' | 'female' | 'other'; bloodGroup: BloodGroup };
  unitsNeeded: number;
  urgency: 'critical' | 'urgent' | 'planned';
}

export const DEMO_SCENARIOS: Record<DemoScenarioKey, DemoScenarioDefinition> = {
  standard: {
    key: 'standard',
    title: 'Two units of B+',
    summary: 'Wave 1 declines, wave 2 answers at once, and five donors race for two slots.',
    patient: { age: 34, gender: 'female', bloodGroup: 'B+' },
    unitsNeeded: 2,
    urgency: 'critical'
  },
  'rare-blood': {
    key: 'rare-blood',
    title: 'One unit of O-',
    summary: 'Only O- donors are compatible, so the pool is small and the search widens.',
    patient: { age: 52, gender: 'male', bloodGroup: 'O-' },
    unitsNeeded: 1,
    urgency: 'critical'
  },
  'mass-casualty': {
    key: 'mass-casualty',
    title: 'Four units of AB+',
    summary: 'A universal recipient, four units needed, and more donors answer than there are slots.',
    patient: { age: 41, gender: 'male', bloodGroup: 'AB+' },
    unitsNeeded: 4,
    urgency: 'critical'
  }
};

export class DemoServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode: number, code = 'DEMO_ERROR') {
    super(message);
    this.name = 'DemoServiceError';
    this.statusCode = statusCode;
    this.code = code;
    Object.setPrototypeOf(this, DemoServiceError.prototype);
  }
}

export interface DemoSessionResult {
  scenarioId: string;
  accessToken: string;
  expiresInSeconds: number;
}

export interface DemoRankedCandidateSnapshot {
  donorId: string;
  firstName: string;
  donorFirstName: string;
  bloodGroup: BloodGroup;
  distanceKm: number;
  score: number;
  wave: number;
  coordinates: [number, number];
  breakdown: {
    proximityScore: number;
    responseScore: number;
    exactMatchBonus: number;
    recencyOfActivity: number;
    fatigueInverse: number;
  };
}

export interface DemoNotifiedDonorEntry {
  donor: IDonor;
  donorUser: { _id: Types.ObjectId | string; name?: string; phone?: string };
  notificationId: Types.ObjectId | string;
}

interface DemoCohortMemberSpec {
  phone: string;
  name: string;
  bloodGroup: BloodGroup;
  gender: Gender;
  ageYears: number;
  weightKg: number;
  distanceKm: number;
  bearingDeg: number;
  stats: {
    notified: number;
    accepted: number;
    declined: number;
    noResponse: number;
    donated: number;
  };
  responseScore: number;
}

const DEMO_COHORT_SPECS: readonly DemoCohortMemberSpec[] = [
  // Wave 1 (1.5 - 4.2 km): 3 compatible donors (B+, O+, O-)
  {
    phone: '+910000880101',
    name: 'Aarav Sharma',
    bloodGroup: 'B+',
    gender: 'male',
    ageYears: 27,
    weightKg: 72,
    distanceKm: 1.9,
    bearingDeg: 35,
    stats: { notified: 6, accepted: 5, declined: 1, noResponse: 0, donated: 3 },
    responseScore: 0.92
  },
  {
    phone: '+910000880102',
    name: 'Priya Nair',
    bloodGroup: 'O+',
    gender: 'female',
    ageYears: 29,
    weightKg: 58,
    distanceKm: 2.8,
    bearingDeg: 145,
    stats: { notified: 5, accepted: 4, declined: 1, noResponse: 0, donated: 2 },
    responseScore: 0.86
  },
  {
    phone: '+910000880103',
    name: 'Vikram Reddy',
    bloodGroup: 'O-',
    gender: 'male',
    ageYears: 33,
    weightKg: 75,
    distanceKm: 3.8,
    bearingDeg: 255,
    stats: { notified: 4, accepted: 3, declined: 1, noResponse: 0, donated: 2 },
    responseScore: 0.82
  },
  // Wave 2 (6.5 - 13.5 km): 7 compatible donors (B+, B-, O+, O-)
  {
    phone: '+910000880201',
    name: 'Rohan Kulkarni',
    bloodGroup: 'B+',
    gender: 'male',
    ageYears: 26,
    weightKg: 70,
    distanceKm: 7.0,
    bearingDeg: 20,
    stats: { notified: 8, accepted: 7, declined: 1, noResponse: 0, donated: 4 },
    responseScore: 0.94
  },
  {
    phone: '+910000880202',
    name: 'Ananya Verma',
    bloodGroup: 'B-',
    gender: 'female',
    ageYears: 25,
    weightKg: 56,
    distanceKm: 8.0,
    bearingDeg: 75,
    stats: { notified: 5, accepted: 4, declined: 1, noResponse: 0, donated: 2 },
    responseScore: 0.88
  },
  {
    phone: '+910000880203',
    name: 'Karthik Rao',
    bloodGroup: 'O+',
    gender: 'male',
    ageYears: 31,
    weightKg: 74,
    distanceKm: 9.0,
    bearingDeg: 130,
    stats: { notified: 7, accepted: 6, declined: 1, noResponse: 0, donated: 3 },
    responseScore: 0.91
  },
  {
    phone: '+910000880204',
    name: 'Sneha Patel',
    bloodGroup: 'O-',
    gender: 'female',
    ageYears: 28,
    weightKg: 59,
    distanceKm: 10.0,
    bearingDeg: 185,
    stats: { notified: 4, accepted: 3, declined: 0, noResponse: 1, donated: 2 },
    responseScore: 0.84
  },
  {
    phone: '+910000880205',
    name: 'Arjun Mehta',
    bloodGroup: 'B+',
    gender: 'male',
    ageYears: 34,
    weightKg: 76,
    distanceKm: 11.0,
    bearingDeg: 235,
    stats: { notified: 6, accepted: 5, declined: 1, noResponse: 0, donated: 3 },
    responseScore: 0.89
  },
  {
    phone: '+910000880206',
    name: 'Divya Menon',
    bloodGroup: 'O+',
    gender: 'female',
    ageYears: 30,
    weightKg: 60,
    distanceKm: 12.1,
    bearingDeg: 285,
    stats: { notified: 5, accepted: 4, declined: 1, noResponse: 0, donated: 2 },
    responseScore: 0.85
  },
  {
    phone: '+910000880207',
    name: 'Siddharth Joshi',
    bloodGroup: 'B+',
    gender: 'male',
    ageYears: 24,
    weightKg: 68,
    distanceKm: 13.1,
    bearingDeg: 330,
    stats: { notified: 3, accepted: 3, declined: 0, noResponse: 0, donated: 1 },
    responseScore: 0.95
  }
];

// Bounded per-request cache of ranked candidates computed during wave execution
const rankedSnapshotStore = new Map<string, DemoRankedCandidateSnapshot[]>();

export function recordDemoWaveRanking(
  requestId: string,
  candidates: DemoRankedCandidateSnapshot[]
): void {
  const existing = rankedSnapshotStore.get(requestId) || [];
  const merged = new Map<string, DemoRankedCandidateSnapshot>();
  for (const item of existing) {
    merged.set(item.donorId, item);
  }
  for (const item of candidates) {
    merged.set(item.donorId, item);
  }
  rankedSnapshotStore.set(requestId, Array.from(merged.values()).sort((a, b) => b.score - a.score));
  if (rankedSnapshotStore.size > 200) {
    const oldestKey = rankedSnapshotStore.keys().next().value;
    if (oldestKey) rankedSnapshotStore.delete(oldestKey);
  }
}

function assertDemoEnabled(): void {
  if (!env.demoEnabled) {
    throw new DemoServiceError('Interactive demo mode is disabled', 404, 'DEMO_DISABLED');
  }
}

function offsetLngLat(
  center: [number, number],
  distanceKm: number,
  bearingDeg: number
): [number, number] {
  const [centerLng, centerLat] = center;
  const latRad = (centerLat * Math.PI) / 180;
  const bearingRad = (bearingDeg * Math.PI) / 180;
  const dLat = (distanceKm * Math.cos(bearingRad)) / 111.32;
  const dLng = (distanceKm * Math.sin(bearingRad)) / (111.32 * Math.cos(latRad));
  return [Number((centerLng + dLng).toFixed(6)), Number((centerLat + dLat).toFixed(6))];
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return Number((2 * 6371 * Math.asin(Math.sqrt(h))).toFixed(2));
}

function createSeededRng(seedStr: string): () => number {
  const digest = crypto.createHash('sha256').update(seedStr).digest();
  let state = digest.readUInt32LE(0);
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function generateDemoUserPhone(): string {
  const timePart = String(Date.now()).slice(-4);
  const randPart = String(crypto.randomInt(1000, 10000));
  return `+910099${timePart}${randPart}`;
}

/**
 * Create an isolated, rate-limited, ephemeral demo visitor session.
 */
export async function createDemoSession(): Promise<DemoSessionResult> {
  assertDemoEnabled();

  const activeDemoRequests = await RequestModel.countDocuments({
    isDemo: true,
    state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
  });

  if (activeDemoRequests >= env.demoMaxConcurrentScenarios) {
    throw new DemoServiceError(
      'Maximum concurrent demo scenarios reached. Please try again shortly.',
      429,
      'DEMO_CONCURRENCY_LIMIT'
    );
  }

  const scenarioId = `demo_${crypto.randomBytes(8).toString('hex')}`;
  const demoExpiresAt = new Date(Date.now() + DEMO_DATA_TTL_MS);

  let user = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      user = await User.create({
        phone: generateDemoUserPhone(),
        name: 'Demo Visitor',
        role: 'requester',
        status: 'active',
        trustScore: 100,
        isDemo: true,
        demoScenarioId: scenarioId,
        demoExpiresAt
      });
      break;
    } catch (err: any) {
      if (err?.code === 11000 && attempt < 2) continue;
      throw err;
    }
  }

  if (!user) {
    throw new DemoServiceError('Unable to allocate ephemeral demo user', 500, 'DEMO_USER_ERROR');
  }

  const accessToken = jwt.sign(
    {
      userId: String(user._id),
      role: user.role,
      demo: true,
      scenarioId
    },
    env.jwtAccessSecret,
    { expiresIn: DEMO_SESSION_TTL_SECONDS }
  );

  return {
    scenarioId,
    accessToken,
    expiresInSeconds: DEMO_SESSION_TTL_SECONDS
  };
}

/**
 * Idempotently ensure the Apollo Jubilee Hills Hyderabad synthetic demo cohort exists
 * with >= 3 Wave 1 donors (1.5-4.2 km) and >= 7 Wave 2 donors (6.5-13.5 km).
 */
export async function ensureDemoSeedCohort(
  centerLngLat: [number, number] = APOLLO_JUBILEE_HILLS_COORDS
): Promise<{ wave1Count: number; wave2Count: number }> {
  const now = new Date();
  const existingNearby = await Donor.aggregate([
    {
      $geoNear: {
        near: { type: 'Point', coordinates: centerLngLat },
        distanceField: 'distanceMeters',
        maxDistance: 14500,
        spherical: true,
        query: {
          seedBatchId: DEMO_SEED_BATCH_ID,
          isSeeded: true,
          availability: 'available',
          nextEligibleAt: { $lte: now },
          'consent.contact': true,
          'consent.whatsapp': true
        }
      }
    }
  ]).exec();

  const existingW1 = existingNearby.filter(
    (d: any) => d.distanceMeters >= 1400 && d.distanceMeters <= 4400
  ).length;
  const existingW2 = existingNearby.filter(
    (d: any) => d.distanceMeters >= 6200 && d.distanceMeters <= 13800
  ).length;

  if (existingW1 >= 3 && existingW2 >= 7) {
    return { wave1Count: existingW1, wave2Count: existingW2 };
  }

  const eligibleDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  for (const spec of DEMO_COHORT_SPECS) {
    const coordinates = offsetLngLat(centerLngLat, spec.distanceKm, spec.bearingDeg);
    const dob = new Date(now.getTime() - spec.ageYears * 365.25 * 24 * 60 * 60 * 1000);

    const user = await User.findOneAndUpdate(
      { phone: spec.phone },
      {
        $set: {
          name: spec.name,
          role: 'donor',
          status: 'active',
          trustScore: 95,
          isDemo: false
        },
        $setOnInsert: {
          phone: spec.phone
        }
      },
      { upsert: true, new: true }
    ).exec();

    await Donor.findOneAndUpdate(
      { userId: user!._id },
      {
        $set: {
          bloodGroup: spec.bloodGroup,
          gender: spec.gender,
          dob,
          weightKg: spec.weightKg,
          location: {
            type: 'Point',
            coordinates
          },
          city: 'Hyderabad',
          pincode: '500033',
          maxTravelKm: 15,
          lastDonationAt: eligibleDate,
          nextEligibleAt: eligibleDate,
          availability: 'available',
          consent: {
            contact: true,
            whatsapp: true,
            version: '1.0',
            at: now
          },
          stats: spec.stats,
          responseScore: spec.responseScore,
          isSeeded: true,
          whatsappVerified: false,
          seedBatchId: DEMO_SEED_BATCH_ID
        },
        $setOnInsert: {
          userId: user!._id
        }
      },
      { upsert: true, new: true }
    ).exec();
  }

  return { wave1Count: 3, wave2Count: 7 };
}

/**
 * Start a scripted, real-pipeline B+ 2-unit demo emergency request at Apollo Jubilee Hills.
 */
export async function startDemoScenario(params: {
  scenarioId: string;
  userId: string;
  scenarioKey?: DemoScenarioKey;
}): Promise<IRequest> {
  assertDemoEnabled();

  const { scenarioId, userId } = params;
  const scenario = DEMO_SCENARIOS[params.scenarioKey ?? 'standard'];

  const existing = await RequestModel.findOne({
    isDemo: true,
    demoScenarioId: scenarioId
  }).exec();
  if (existing) {
    return existing;
  }

  const activeDemoRequests = await RequestModel.countDocuments({
    isDemo: true,
    state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
  });
  if (activeDemoRequests >= env.demoMaxConcurrentScenarios) {
    throw new DemoServiceError(
      'Maximum concurrent demo scenarios reached. Please try again shortly.',
      429,
      'DEMO_CONCURRENCY_LIMIT'
    );
  }

  await ensureDemoSeedCohort(APOLLO_JUBILEE_HILLS_COORDS);

  const now = new Date();
  const demoExpiresAt = new Date(now.getTime() + DEMO_DATA_TTL_MS);
  const expiresAt = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const compatibleGroups = getCompatibleBloodGroups(scenario.patient.bloodGroup);
  const code = `DM-${generateDemoCodeSuffix()}`;

  const request = await RequestModel.create({
    code,
    requesterId: userId,
    patient: { ...scenario.patient },
    unitsNeeded: scenario.unitsNeeded,
    unitsConfirmed: 0,
    hospital: {
      name: 'Apollo Hospital, Road No 72, Jubilee Hills, Hyderabad',
      address: 'Road No 72, Film Nagar, Jubilee Hills, Hyderabad, Telangana 500033',
      location: {
        type: 'Point',
        coordinates: [...APOLLO_JUBILEE_HILLS_COORDS]
      }
    },
    urgency: scenario.urgency,
    compatibleGroups,
    state: 'OPEN',
    currentWave: 0,
    radiusKm: 5,
    expiresAt,
    isDemo: true,
    demoScenarioId: scenarioId,
    demoExpiresAt,
    message: `Urgent need for ${scenario.unitsNeeded} unit(s) of ${scenario.patient.bloodGroup} at Apollo Hospital, Road No 72, Jubilee Hills, Hyderabad`
  });

  await appendAuditEvent({
    requestId: request._id,
    actor: String(userId),
    type: 'REQUEST_CREATED',
    payload: {
      code: request.code,
      unitsNeeded: request.unitsNeeded,
      bloodGroup: request.patient.bloodGroup,
      hospital: request.hospital.name
    },
    isDemo: true,
    demoScenarioId: scenarioId,
    demoExpiresAt,
    chainScope: `demo:${scenarioId}`
  });

  sseManager.broadcastToRequest(request._id.toString(), {
    type: 'request.created',
    payload: {
      requestId: request._id.toString(),
      code: request.code,
      patient: request.patient,
      compatibleGroups: request.compatibleGroups,
      unitsNeeded: request.unitsNeeded,
      hospital: request.hospital,
      state: 'OPEN'
    }
  });

  triggerWave(request._id.toString(), 1).catch((err) => {
    logger.error(`[DemoService] Failed to trigger Wave 1 for ${request._id}`, err);
  });

  scheduleRequestExpiry(request._id.toString(), expiresAt);

  return request;
}

/**
 * Execute deterministic scripted wave responses for demo scenarios:
 * - Wave 1: 2 declines (others no-response) -> 0 units confirmed -> escalates to Wave 2
 * - Wave 2: 1 decline, 1 no-response, and 5 simultaneous accepts via Promise.all
 *   -> real atomic concurrency selects 2 ACCEPTED + 3 WAITLISTED -> FULFILLED
 */
export function runDemoScenarioWaveBehavior(
  request: IRequest,
  waveNumber: number,
  notifiedDonors: DemoNotifiedDonorEntry[],
  registerTimer: (requestId: string, timer: NodeJS.Timeout) => void
): void {
  if (!request.isDemo || notifiedDonors.length === 0) {
    return;
  }

  const requestId = request._id.toString();
  const seed = `${request.demoScenarioId || requestId}:${waveNumber}`;
  const rng = createSeededRng(seed);
  const shuffled = deterministicShuffle(notifiedDonors, rng);

  // Adapt simulation delay so tests with DEMO_WAVE_SECONDS=1 finish Wave 1 declines
  // cleanly before Wave 2 triggers, while default 6s waves wait ~1.5s.
  const waveMs = Math.max(500, env.demoWaveSeconds * 1000);
  const simDelayMs = Math.min(1500, Math.max(150, Math.floor(waveMs * 0.4)));

  if (waveNumber === 1) {
    const timer = setTimeout(async () => {
      try {
        const freshReq = await RequestModel.findById(requestId).select(
          'state unitsConfirmed unitsNeeded'
        );
        if (
          !freshReq ||
          TERMINAL_STATES.includes(freshReq.state) ||
          freshReq.unitsConfirmed >= freshReq.unitsNeeded
        ) {
          return;
        }

        const decliners = shuffled.slice(0, Math.min(2, shuffled.length));
        for (const entry of decliners) {
          await declineRequestForDonor({
            donor: entry.donor,
            donorUser: entry.donorUser,
            notificationId: entry.notificationId
          });
        }
      } catch (err: any) {
        logger.warn('[DemoService] Wave 1 scripted decline error', err);
      }
    }, simDelayMs);

    registerTimer(requestId, timer);
    return;
  }

  if (waveNumber === 2) {
    const timer = setTimeout(async () => {
      try {
        const freshReq = await RequestModel.findById(requestId).select(
          'state unitsConfirmed unitsNeeded'
        );
        if (
          !freshReq ||
          TERMINAL_STATES.includes(freshReq.state) ||
          freshReq.unitsConfirmed >= freshReq.unitsNeeded
        ) {
          return;
        }

        const hasFullWave2Cohort = shuffled.length >= 7;
        const decliner = hasFullWave2Cohort ? shuffled[0] : null;
        // When >= 7 donors are notified, shuffled[1] remains no-response
        const accepters = hasFullWave2Cohort
          ? shuffled.slice(2, 7)
          : shuffled.slice(0, Math.min(5, shuffled.length));

        if (decliner) {
          await declineRequestForDonor({
            donor: decliner.donor,
            donorUser: decliner.donorUser,
            notificationId: decliner.notificationId
          });
        }

        await Promise.all(
          accepters.map((entry) =>
            acceptRequestForDonor({
              requestIdOrCode: requestId,
              donor: entry.donor,
              donorUser: entry.donorUser,
              screeningAnswers: {
                feelingWell: true,
                noFever: true,
                noMeds: true,
                weightOk: true
              }
            })
          )
        );
      } catch (err: any) {
        logger.warn('[DemoService] Wave 2 scripted contention error', err);
      }
    }, simDelayMs);

    registerTimer(requestId, timer);
  }
}

/**
 * Reconstruct complete scenario state from MongoDB (plus cached rankings if present)
 * for mid-tour browser refresh recovery.
 */
export async function getDemoScenarioState(scenarioId: string) {
  assertDemoEnabled();

  const request = await RequestModel.findOne({
    isDemo: true,
    demoScenarioId: scenarioId
  })
    .lean()
    .exec();

  if (!request) {
    return {
      request: null,
      waves: [],
      rankedCandidates: [],
      notifications: [],
      acceptances: [],
      auditEvents: [],
      timelineEvents: [],
      auditVerification: { valid: true, count: 0 }
    };
  }

  const requestIdStr = String(request._id);
  const hospitalCoords = request.hospital?.location?.coordinates as [number, number];

  const [notificationsRaw, acceptancesRaw, auditEventsRawDesc, auditVerification] =
    await Promise.all([
      NotificationModel.find({ requestId: request._id })
        .populate({ path: 'donorId', populate: { path: 'userId', select: 'name phone' } })
        .sort({ wave: 1, createdAt: 1 })
        .lean()
        .exec(),
      Acceptance.find({ requestId: request._id })
        .populate({ path: 'donorId', populate: { path: 'userId', select: 'name phone' } })
        .sort({ acceptedAt: 1 })
        .lean()
        .exec(),
      AuditEvent.find({ chainScope: `demo:${scenarioId}` })
        .sort({ createdAt: -1, _id: -1 })
        .limit(10)
        .lean()
        .exec(),
      verifyAuditChain(`demo:${scenarioId}`)
    ]);

  const auditEvents = [...auditEventsRawDesc].reverse().map((evt: any) => ({
    id: String(evt._id),
    _id: String(evt._id),
    type: evt.type,
    actor: evt.actor,
    prevHash: evt.prevHash,
    hash: evt.hash,
    chainScope: evt.chainScope,
    createdAt: evt.createdAt,
    payload: evt.payload
  }));

  const notifications = notificationsRaw.map((notif: any) => {
    const donor = notif.donorId;
    const donorUser = donor?.userId;
    const donorCoords = donor?.location?.coordinates as [number, number] | undefined;
    const distanceKm =
      hospitalCoords && donorCoords ? haversineKm(hospitalCoords, donorCoords) : undefined;
    const firstName = donorUser?.name ? String(donorUser.name).split(' ')[0] : 'Donor';

    return {
      id: String(notif._id),
      _id: String(notif._id),
      donorId: donor?._id ? String(donor._id) : String(notif.donorId),
      donorFirstName: firstName,
      firstName,
      bloodGroup: donor?.bloodGroup,
      distanceKm,
      coordinates: donorCoords,
      wave: notif.wave,
      status: notif.status,
      response: notif.response,
      phoneMasked: donorUser?.phone ? maskPhone(donorUser.phone) : undefined,
      createdAt: notif.createdAt
    };
  });

  const acceptances = acceptancesRaw.map((acc: any) => {
    const donor = acc.donorId;
    const donorUser = donor?.userId;
    const firstName = donorUser?.name ? String(donorUser.name).split(' ')[0] : 'Donor';
    const isAccepted = acc.status === 'ACCEPTED';
    const rawPhone: string | undefined = donorUser?.phone;
    const maskedPhone = rawPhone ? maskPhone(rawPhone) : undefined;

    return {
      id: String(acc._id),
      _id: String(acc._id),
      donorId: donor?._id ? String(donor._id) : String(acc.donorId),
      donorFirstName: firstName,
      firstName,
      bloodGroup: donor?.bloodGroup,
      status: acc.status,
      acceptedAt: acc.acceptedAt,
      contactUnlocked: isAccepted,
      phone: isAccepted ? rawPhone : undefined,
      donorPhoneRevealed: isAccepted ? rawPhone : undefined,
      donorPhoneMasked: maskedPhone,
      phoneMasked: maskedPhone,
      coordinates: donor?.location?.coordinates
    };
  });

  // Reconstruct ranked candidates from in-memory wave cache or fallback to notified donors
  let rankedCandidates = rankedSnapshotStore.get(requestIdStr) || [];
  if (rankedCandidates.length === 0 && notificationsRaw.length > 0) {
    const inputs: DonorRankingInput[] = [];
    const metaByDonorId = new Map<
      string,
      { firstName: string; bloodGroup: BloodGroup; distanceKm: number; wave: number; coordinates: [number, number] }
    >();

    for (const notif of notificationsRaw as any[]) {
      const donor = notif.donorId;
      if (!donor?._id || !donor.location?.coordinates) continue;
      const donorId = String(donor._id);
      const waveCfg = WAVE_SCHEDULE.find((w) => w.waveNumber === notif.wave);
      const radiusKm = waveCfg?.radiusKm || request.radiusKm || 15;
      const distanceKm = haversineKm(hospitalCoords, donor.location.coordinates);
      const firstName = donor.userId?.name ? String(donor.userId.name).split(' ')[0] : 'Donor';

      inputs.push({
        donorId,
        distanceKm,
        radiusKm,
        donorBloodGroup: donor.bloodGroup,
        patientBloodGroup: request.patient.bloodGroup,
        stats: donor.stats,
        lastActiveAt: donor.updatedAt ?? undefined
      });

      metaByDonorId.set(donorId, {
        firstName,
        bloodGroup: donor.bloodGroup,
        distanceKm,
        wave: notif.wave,
        coordinates: donor.location.coordinates
      });
    }

    rankedCandidates = rankCandidates(inputs).map((r) => {
      const meta = metaByDonorId.get(r.donorId)!;
      return {
        donorId: r.donorId,
        firstName: meta.firstName,
        donorFirstName: meta.firstName,
        bloodGroup: meta.bloodGroup,
        distanceKm: meta.distanceKm,
        score: r.score,
        wave: meta.wave,
        coordinates: meta.coordinates,
        breakdown: r.breakdown
      };
    });
  }

  const waves = WAVE_SCHEDULE.filter((w) => w.waveNumber <= (request.currentWave || 0)).map((w) => {
    const waveNotifs = notifications.filter((n) => n.wave === w.waveNumber);
    return {
      wave: w.waveNumber,
      radiusKm: w.radiusKm,
      notifiedCount: waveNotifs.length
    };
  });

  const timelineEvents = auditEvents.map((evt) => ({
    type: evt.type,
    timestamp: evt.createdAt,
    payload: evt.payload
  }));

  return {
    request: {
      id: requestIdStr,
      _id: requestIdStr,
      code: request.code,
      patient: request.patient,
      compatibleGroups: request.compatibleGroups,
      unitsNeeded: request.unitsNeeded,
      unitsConfirmed: request.unitsConfirmed,
      hospital: request.hospital,
      urgency: request.urgency,
      state: request.state,
      currentWave: request.currentWave,
      radiusKm: request.radiusKm,
      isDemo: true,
      demoScenarioId: request.demoScenarioId,
      expiresAt: request.expiresAt
    },
    waves,
    rankedCandidates,
    notifications,
    acceptances,
    auditEvents,
    timelineEvents,
    auditVerification
  };
}

/**
 * Verify cryptographic integrity of the isolated audit hash chain for a demo scenario.
 */
export async function verifyDemoScenarioChain(scenarioId: string): Promise<{
  valid: boolean;
  count: number;
  brokenAtId?: string;
}> {
  assertDemoEnabled();
  return verifyAuditChain(`demo:${scenarioId}`);
}
