import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { Donor } from '../../src/models/Donor.js';
import { RequestModel } from '../../src/models/Request.js';
import { User } from '../../src/models/User.js';
import { clearPublicStatsCache } from '../../src/services/stats/statsCache.js';
import { WAVE_SCHEDULE } from '../../src/services/waveService.js';

describe('API Integration: GET /api/v1/stats Public Statistics Endpoint', () => {
  const MONGODB_TEST_URI =
    process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';

  let uniqueCounter = 0;

  function nextHash(prefix: string): string {
    uniqueCounter += 1;
    return `${prefix}_${uniqueCounter}_${Date.now()}`;
  }

  async function clearStatsCollections(): Promise<void> {
    await Promise.all([
      Donor.deleteMany({}),
      AuditEvent.deleteMany({}),
      RequestModel.deleteMany({}),
      User.deleteMany({})
    ]);
  }

  async function createDonorRecord(params: {
    phone: string;
    isSeeded?: boolean;
  }): Promise<void> {
    const user = await User.create({
      phone: params.phone,
      name: `Stats Donor ${params.phone}`,
      role: 'donor',
      status: 'active'
    });

    await Donor.create({
      userId: user._id,
      bloodGroup: 'O+',
      gender: 'male',
      dob: new Date('1994-05-15T00:00:00.000Z'),
      location: {
        type: 'Point',
        coordinates: [78.442, 17.415]
      },
      city: 'Hyderabad',
      pincode: '500034',
      ...(params.isSeeded !== undefined ? { isSeeded: params.isSeeded } : {})
    });
  }

  async function createAuditPair(params: {
    requestId: Types.ObjectId;
    baseMs: number;
    wave1LatencyMs: number;
    isDemo?: boolean;
    chainScope?: string;
    extraWaveNumbers?: number[];
  }): Promise<void> {
    const isDemo = params.isDemo ?? false;
    const chainScope = params.chainScope ?? (isDemo ? `demo:${params.requestId.toString()}` : 'prod');

    await AuditEvent.create({
      requestId: params.requestId,
      actor: 'stats-test-actor',
      type: 'REQUEST_CREATED',
      payload: { code: `RS-${params.requestId.toString().slice(-6)}` },
      prevHash: '0'.repeat(64),
      hash: nextHash('req_created'),
      isDemo,
      chainScope,
      createdAt: new Date(params.baseMs)
    });

    await AuditEvent.create({
      requestId: params.requestId,
      actor: 'system:waveService',
      type: 'WAVE_DISPATCHED',
      payload: { waveNumber: 1, radiusKm: 5, notifiedCount: 2 },
      prevHash: nextHash('prev_w1'),
      hash: nextHash('wave1'),
      isDemo,
      chainScope,
      createdAt: new Date(params.baseMs + params.wave1LatencyMs)
    });

    if (params.extraWaveNumbers) {
      for (const waveNumber of params.extraWaveNumbers) {
        await AuditEvent.create({
          requestId: params.requestId,
          actor: 'system:waveService',
          type: 'WAVE_DISPATCHED',
          payload: { waveNumber, radiusKm: waveNumber * 10, notifiedCount: 4 },
          prevHash: nextHash(`prev_w${waveNumber}`),
          hash: nextHash(`wave${waveNumber}`),
          isDemo,
          chainScope,
          createdAt: new Date(params.baseMs + params.wave1LatencyMs + waveNumber * 10000)
        });
      }
    }
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await Promise.all([
      User.createIndexes(),
      Donor.createIndexes(),
      RequestModel.createIndexes(),
      AuditEvent.createIndexes()
    ]);
    await clearStatsCollections();
  });

  beforeEach(async () => {
    clearPublicStatsCache();
    await clearStatsCollections();
  });

  afterAll(async () => {
    await clearStatsCollections();
    await mongoose.disconnect();
  });

  it('returns 200 with zero donor counts, null dispatch medians, and waveEngine matching waveService.ts on an empty DB', async () => {
    const res = await request(app).get('/api/v1/stats');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.donors).toEqual({
      seeded: 0,
      real: 0,
      total: 0
    });
    expect(res.body.dispatch).toEqual({
      demoRuns: { sampleCount: 0, medianDispatchMs: null },
      realRuns: { sampleCount: 0, medianDispatchMs: null },
      allRuns: { sampleCount: 0, medianDispatchMs: null }
    });

    let cumulativeDelayMinutes = 0;
    const expectedWaves = WAVE_SCHEDULE.map((wave, index) => {
      if (index > 0) {
        cumulativeDelayMinutes += WAVE_SCHEDULE[index - 1].waitMinutesCritical;
      }
      return {
        waveNumber: wave.waveNumber,
        radiusKm: wave.radiusKm,
        delayMinutes: cumulativeDelayMinutes
      };
    });

    expect(res.body.waveEngine).toEqual({
      waveCount: WAVE_SCHEDULE.length,
      maxRadiusKm: Math.max(...WAVE_SCHEDULE.map((w) => w.radiusKm)),
      waves: expectedWaves
    });
  });

  it('accurately separates seeded donors (isSeeded: true) from real donors (isSeeded: false / omitted)', async () => {
    await createDonorRecord({ phone: '+910000000101', isSeeded: true });
    await createDonorRecord({ phone: '+910000000102', isSeeded: true });
    await createDonorRecord({ phone: '+910000000103', isSeeded: true });
    await createDonorRecord({ phone: '+919800000101', isSeeded: false });
    await createDonorRecord({ phone: '+919800000102' });

    const res = await request(app).get('/api/v1/stats');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.donors).toEqual({
      seeded: 3,
      real: 2,
      total: 5
    });
  });

  it('computes exact median latency for odd sample counts and ignores wave 2+ WAVE_DISPATCHED and unpaired events', async () => {
    const baseMs = Date.UTC(2026, 5, 1, 10, 0, 0);
    const req1 = new Types.ObjectId();
    const req2 = new Types.ObjectId();
    const req3 = new Types.ObjectId();
    const unpairedCreatedReq = new Types.ObjectId();
    const unpairedWave1Req = new Types.ObjectId();

    await createAuditPair({
      requestId: req1,
      baseMs,
      wave1LatencyMs: 120,
      extraWaveNumbers: [2, 3]
    });
    await createAuditPair({
      requestId: req2,
      baseMs: baseMs + 60_000,
      wave1LatencyMs: 850,
      extraWaveNumbers: [2, 4]
    });
    await createAuditPair({
      requestId: req3,
      baseMs: baseMs + 120_000,
      wave1LatencyMs: 340
    });

    // Unpaired REQUEST_CREATED (no wave 1 dispatched yet)
    await AuditEvent.create({
      requestId: unpairedCreatedReq,
      actor: 'stats-test-actor',
      type: 'REQUEST_CREATED',
      payload: { code: 'RS-UNPAIR1' },
      prevHash: '0'.repeat(64),
      hash: nextHash('unpaired_created'),
      isDemo: false,
      chainScope: 'prod',
      createdAt: new Date(baseMs + 180_000)
    });

    // Unpaired WAVE_DISPATCHED wave 1 (no REQUEST_CREATED)
    await AuditEvent.create({
      requestId: unpairedWave1Req,
      actor: 'system:waveService',
      type: 'WAVE_DISPATCHED',
      payload: { waveNumber: 1, radiusKm: 5, notifiedCount: 1 },
      prevHash: '0'.repeat(64),
      hash: nextHash('unpaired_wave1'),
      isDemo: false,
      chainScope: 'prod',
      createdAt: new Date(baseMs + 240_000)
    });

    const res = await request(app).get('/api/v1/stats');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // Latencies: [120, 340, 850] -> median 340
    expect(res.body.dispatch).toEqual({
      demoRuns: { sampleCount: 0, medianDispatchMs: null },
      realRuns: { sampleCount: 3, medianDispatchMs: 340 },
      allRuns: { sampleCount: 3, medianDispatchMs: 340 }
    });
  });

  it('computes exact median latency for even sample counts and separates demoRuns from realRuns across all demo markers', async () => {
    const baseMs = Date.UTC(2026, 5, 1, 12, 0, 0);

    // Demo 1 & 2: isDemo: true + demo: chainScope
    const demoReq1 = new Types.ObjectId();
    const demoReq2 = new Types.ObjectId();
    await createAuditPair({
      requestId: demoReq1,
      baseMs,
      wave1LatencyMs: 100,
      isDemo: true,
      chainScope: 'demo:scn_1',
      extraWaveNumbers: [2, 3]
    });
    await createAuditPair({
      requestId: demoReq2,
      baseMs: baseMs + 10_000,
      wave1LatencyMs: 200,
      isDemo: true,
      chainScope: 'demo:scn_2'
    });

    // Demo 3: chainScope starting with 'demo:' even if isDemo flag is false on AuditEvent
    const demoReq3 = new Types.ObjectId();
    await createAuditPair({
      requestId: demoReq3,
      baseMs: baseMs + 20_000,
      wave1LatencyMs: 400,
      isDemo: false,
      chainScope: 'demo:scn_3'
    });

    // Demo 4: linked RequestModel with isDemo: true even when AuditEvents lack demo flags
    const requester = await User.create({
      phone: '+910099000099',
      name: 'Demo Linked Requester',
      role: 'requester',
      status: 'active',
      isDemo: true,
      demoScenarioId: 'demo_scn_4'
    });
    const linkedDemoRequest = await RequestModel.create({
      code: 'RS-DEMO4',
      requesterId: requester._id,
      patient: { age: 30, gender: 'female', bloodGroup: 'A+' },
      unitsNeeded: 1,
      hospital: {
        name: 'Demo Isolation Hospital',
        address: 'Hyderabad',
        location: { type: 'Point', coordinates: [78.44, 17.41] }
      },
      urgency: 'critical',
      compatibleGroups: ['A+', 'A-', 'O+', 'O-'],
      expiresAt: new Date(Date.now() + 3600_000),
      isDemo: true,
      demoScenarioId: 'demo_scn_4'
    });
    await createAuditPair({
      requestId: linkedDemoRequest._id as Types.ObjectId,
      baseMs: baseMs + 30_000,
      wave1LatencyMs: 600,
      isDemo: false,
      chainScope: 'prod'
    });

    // Real runs (2 samples): 500 ms and 1100 ms -> median 800 ms
    const realReq1 = new Types.ObjectId();
    const realReq2 = new Types.ObjectId();
    await createAuditPair({
      requestId: realReq1,
      baseMs: baseMs + 40_000,
      wave1LatencyMs: 500,
      isDemo: false,
      chainScope: 'prod',
      extraWaveNumbers: [2]
    });
    await createAuditPair({
      requestId: realReq2,
      baseMs: baseMs + 50_000,
      wave1LatencyMs: 1100,
      isDemo: false,
      chainScope: 'prod'
    });

    const res = await request(app).get('/api/v1/stats');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    // Demo latencies: [100, 200, 400, 600] -> (200 + 400) / 2 = 300
    // Real latencies: [500, 1100] -> (500 + 1100) / 2 = 800
    // All latencies: [100, 200, 400, 500, 600, 1100] -> (400 + 500) / 2 = 450
    expect(res.body.dispatch).toEqual({
      demoRuns: { sampleCount: 4, medianDispatchMs: 300 },
      realRuns: { sampleCount: 2, medianDispatchMs: 800 },
      allRuns: { sampleCount: 6, medianDispatchMs: 450 }
    });
  });
});
