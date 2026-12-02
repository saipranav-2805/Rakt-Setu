import { Types } from 'mongoose';
import { AuditEvent } from '../../models/AuditEvent.js';
import { Donor } from '../../models/Donor.js';
import { RequestModel } from '../../models/Request.js';
import { WAVE_SCHEDULE } from '../waveService.js';

export interface DispatchRunStats {
  sampleCount: number;
  medianDispatchMs: number | null;
}

export interface PublicWaveInfo {
  waveNumber: number;
  radiusKm: number;
  delayMinutes: number;
}

export interface PublicStats {
  donors: {
    seeded: number;
    real: number;
    total: number;
  };
  dispatch: {
    demoRuns: DispatchRunStats;
    realRuns: DispatchRunStats;
    allRuns: DispatchRunStats;
  };
  waveEngine: {
    waveCount: number;
    maxRadiusKm: number;
    waves: PublicWaveInfo[];
  };
}

interface AuditTimingRecord {
  requestId?: Types.ObjectId;
  createdAt: Date;
  chainScope?: string;
  isDemo?: boolean;
}

/**
 * Compute sample count and median dispatch latency in milliseconds.
 * Returns null median when sampleCount is 0.
 */
function computeMedianStats(samples: number[]): DispatchRunStats {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      medianDispatchMs: null
    };
  }

  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianDispatchMs =
    sorted.length % 2 === 1
      ? sorted[mid]
      : Math.round((sorted[mid - 1] + sorted[mid]) / 2);

  return {
    sampleCount: sorted.length,
    medianDispatchMs
  };
}

/**
 * Index earliest audit event per requestId from a chronological query result.
 */
function indexEarliestByRequestId(records: AuditTimingRecord[]): Map<string, AuditTimingRecord> {
  const byRequestId = new Map<string, AuditTimingRecord>();
  for (const record of records) {
    if (!record.requestId) {
      continue;
    }
    const key = String(record.requestId);
    if (!byRequestId.has(key)) {
      byRequestId.set(key, record);
    }
  }
  return byRequestId;
}

/**
 * Derive public wave engine configuration directly from waveService exports.
 */
function buildWaveEngineStats(): PublicStats['waveEngine'] {
  let cumulativeDelayMinutes = 0;
  const waves: PublicWaveInfo[] = WAVE_SCHEDULE.map((wave, index) => {
    if (index > 0) {
      cumulativeDelayMinutes += WAVE_SCHEDULE[index - 1].waitMinutesCritical;
    }
    return {
      waveNumber: wave.waveNumber,
      radiusKm: wave.radiusKm,
      delayMinutes: cumulativeDelayMinutes
    };
  });

  const maxRadiusKm = waves.reduce((max, wave) => Math.max(max, wave.radiusKm), 0);

  return {
    waveCount: waves.length,
    maxRadiusKm,
    waves
  };
}

/**
 * Query MongoDB for honest, real-time public platform statistics:
 * donor counts split by seeded vs real, measured wave-1 dispatch latencies,
 * and active wave engine geometry.
 */
export async function getPublicStats(): Promise<PublicStats> {
  const [seededDonors, realDonors, createdEvents, wave1Events] = await Promise.all([
    Donor.countDocuments({ isSeeded: true }),
    Donor.countDocuments({ isSeeded: { $ne: true } }),
    AuditEvent.find({ type: 'REQUEST_CREATED', requestId: { $ne: null } })
      .sort({ createdAt: 1, _id: 1 })
      .select('requestId createdAt chainScope isDemo')
      .lean<AuditTimingRecord[]>(),
    AuditEvent.find({
      type: 'WAVE_DISPATCHED',
      'payload.waveNumber': 1,
      requestId: { $ne: null }
    })
      .sort({ createdAt: 1, _id: 1 })
      .select('requestId createdAt chainScope isDemo')
      .lean<AuditTimingRecord[]>()
  ]);

  const createdByRequest = indexEarliestByRequestId(createdEvents);
  const wave1ByRequest = indexEarliestByRequestId(wave1Events);

  const matchedPairs: Array<{
    reqId: string;
    requestObjectId: Types.ObjectId;
    created: AuditTimingRecord;
    wave1: AuditTimingRecord;
    latencyMs: number;
  }> = [];

  for (const [reqId, wave1] of wave1ByRequest.entries()) {
    const created = createdByRequest.get(reqId);
    if (!created || !wave1.requestId) {
      continue;
    }
    const createdMs = new Date(created.createdAt).getTime();
    const wave1Ms = new Date(wave1.createdAt).getTime();
    if (!Number.isFinite(createdMs) || !Number.isFinite(wave1Ms) || wave1Ms < createdMs) {
      continue;
    }
    matchedPairs.push({
      reqId,
      requestObjectId: wave1.requestId,
      created,
      wave1,
      latencyMs: wave1Ms - createdMs
    });
  }

  const demoRequestIdSet = new Set<string>();
  if (matchedPairs.length > 0) {
    const demoRequests = await RequestModel.find({
      _id: { $in: matchedPairs.map((pair) => pair.requestObjectId) },
      isDemo: true
    })
      .select('_id')
      .lean<Array<{ _id: Types.ObjectId }>>();

    for (const req of demoRequests) {
      demoRequestIdSet.add(String(req._id));
    }
  }

  const demoLatencies: number[] = [];
  const realLatencies: number[] = [];
  const allLatencies: number[] = [];

  for (const pair of matchedPairs) {
    const isDemoRun =
      demoRequestIdSet.has(pair.reqId) ||
      (typeof pair.created.chainScope === 'string' && pair.created.chainScope.startsWith('demo:')) ||
      (typeof pair.wave1.chainScope === 'string' && pair.wave1.chainScope.startsWith('demo:')) ||
      pair.created.isDemo === true ||
      pair.wave1.isDemo === true;

    allLatencies.push(pair.latencyMs);
    if (isDemoRun) {
      demoLatencies.push(pair.latencyMs);
    } else {
      realLatencies.push(pair.latencyMs);
    }
  }

  return {
    donors: {
      seeded: seededDonors,
      real: realDonors,
      total: seededDonors + realDonors
    },
    dispatch: {
      demoRuns: computeMedianStats(demoLatencies),
      realRuns: computeMedianStats(realLatencies),
      allRuns: computeMedianStats(allLatencies)
    },
    waveEngine: buildWaveEngineStats()
  };
}
