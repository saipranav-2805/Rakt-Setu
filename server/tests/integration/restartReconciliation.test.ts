import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { NotificationModel } from '../../src/models/Notification.js';
import { RequestModel } from '../../src/models/Request.js';
import { User } from '../../src/models/User.js';
import { appendAuditEvent } from '../../src/services/audit/hashChain.js';
import {
  getScheduledJobKeys,
  reconcileActiveRequests,
  resetWaveSchedulerForTests
} from '../../src/services/waveService.js';

describe('API Integration: Mid-Wave Restart Reconciliation & Health Check', () => {
  const MONGODB_TEST_URI =
    process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';
  const TEST_REQUESTER_PHONE = '+919822300001';
  const TEST_CODES = ['RS-REC001', 'RS-REC002', 'RS-REC003'];

  let requesterId: mongoose.Types.ObjectId;
  const createdRequestIds: mongoose.Types.ObjectId[] = [];

  async function cleanupTestData(): Promise<void> {
    const existingRequests = await RequestModel.find({ code: { $in: TEST_CODES } }).select('_id');
    const ids = Array.from(
      new Set([
        ...createdRequestIds.map((id) => id.toString()),
        ...existingRequests.map((doc) => doc._id.toString())
      ])
    ).map((id) => new mongoose.Types.ObjectId(id));

    if (ids.length > 0) {
      await Promise.all([
        AuditEvent.deleteMany({ requestId: { $in: ids } }),
        NotificationModel.deleteMany({ requestId: { $in: ids } }),
        RequestModel.deleteMany({ _id: { $in: ids } })
      ]);
    }

    createdRequestIds.length = 0;
  }

  async function createTestRequest(overrides: Record<string, unknown> = {}) {
    const _id = new mongoose.Types.ObjectId();
    const doc = await RequestModel.create({
      _id,
      code: `RS-REC00${createdRequestIds.length + 1}`,
      requesterId,
      patient: {
        age: 34,
        gender: 'male',
        bloodGroup: 'O+'
      },
      unitsNeeded: 1,
      unitsConfirmed: 0,
      hospital: {
        name: 'City Trauma Centre',
        address: 'Banjara Hills, Hyderabad',
        location: {
          type: 'Point',
          coordinates: [78.4483, 17.4156]
        }
      },
      urgency: 'critical',
      compatibleGroups: ['O+', 'O-'],
      state: 'MATCHING',
      currentWave: 1,
      radiusKm: 5,
      expiresAt: new Date(Date.now() + 3_600_000),
      ...overrides
    });

    createdRequestIds.push(doc._id);
    return doc;
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await cleanupTestData();
    await User.deleteMany({ phone: TEST_REQUESTER_PHONE });

    const requester = await User.create({
      phone: TEST_REQUESTER_PHONE,
      name: 'Phase4 Reconcile Requester',
      role: 'requester',
      status: 'active',
      phoneVerifiedAt: new Date()
    });
    requesterId = requester._id;
  });

  beforeEach(() => {
    resetWaveSchedulerForTests();
  });

  afterEach(async () => {
    resetWaveSchedulerForTests();
    await cleanupTestData();
  });

  afterAll(async () => {
    resetWaveSchedulerForTests();
    await cleanupTestData();
    await User.deleteMany({ phone: TEST_REQUESTER_PHONE });
    await mongoose.disconnect();
  });

  it('mid-wave restart simulation preserves Wave 1 without re-dispatch and schedules Wave 2 + expiry', async () => {
    const preId = new mongoose.Types.ObjectId();
    const reqDoc = await createTestRequest({
      _id: preId,
      code: 'RS-REC001',
      state: 'MATCHING',
      currentWave: 1,
      radiusKm: 5,
      nextWaveAt: new Date(Date.now() + 30_000),
      scheduledWaveKey: `wave:${preId.toString()}:1`,
      scheduledExpiryKey: `expiry:${preId.toString()}`,
      expiresAt: new Date(Date.now() + 3_600_000)
    });

    await appendAuditEvent({
      requestId: reqDoc._id,
      actor: 'SYSTEM_WAVE_SCHEDULER',
      type: 'WAVE_DISPATCHED',
      payload: {
        waveNumber: 1,
        radiusKm: 5,
        notifiedCount: 0
      }
    });

    // Simulate process memory loss on restart
    resetWaveSchedulerForTests();
    expect(getScheduledJobKeys()).toEqual({ waveKeys: [], expiryKeys: [] });

    const summary = await reconcileActiveRequests();
    const reqId = reqDoc._id.toString();
    const expectedWave2Key = `wave:${reqId}:2`;
    const expectedWave1Key = `wave:${reqId}:1`;
    const expectedExpiryKey = `expiry:${reqId}`;

    const waveDispatchedEvents = await AuditEvent.find({
      requestId: reqDoc._id,
      type: 'WAVE_DISPATCHED'
    }).exec();
    expect(waveDispatchedEvents).toHaveLength(1);
    expect(waveDispatchedEvents[0].payload.waveNumber).toBe(1);

    const refreshed = await RequestModel.findById(reqDoc._id).exec();
    expect(refreshed).not.toBeNull();
    expect(refreshed?.currentWave).toBe(1);
    expect(refreshed?.state).toBe('MATCHING');

    const keys = getScheduledJobKeys();
    expect(keys.waveKeys).toContain(expectedWave2Key);
    expect(keys.waveKeys).not.toContain(expectedWave1Key);
    expect(keys.expiryKeys).toContain(expectedExpiryKey);
    expect(summary.scheduledWaveKeys).toContain(expectedWave2Key);
  });

  it('overdue wave wake catch-up executes Wave 2 once without duplicating Wave 1', async () => {
    const preId = new mongoose.Types.ObjectId();
    const reqDoc = await createTestRequest({
      _id: preId,
      code: 'RS-REC002',
      state: 'MATCHING',
      currentWave: 1,
      radiusKm: 5,
      nextWaveAt: new Date(Date.now() - 5000),
      scheduledWaveKey: `wave:${preId.toString()}:1`,
      expiresAt: new Date(Date.now() + 3_600_000)
    });

    await appendAuditEvent({
      requestId: reqDoc._id,
      actor: 'SYSTEM_WAVE_SCHEDULER',
      type: 'WAVE_DISPATCHED',
      payload: {
        waveNumber: 1,
        radiusKm: 5,
        notifiedCount: 0
      }
    });

    resetWaveSchedulerForTests();
    await reconcileActiveRequests();

    // Wait briefly (~150ms+) for immediate 0ms timer + MongoDB Wave 2 execution
    await new Promise((resolve) => setTimeout(resolve, 150));
    for (let i = 0; i < 10; i++) {
      const wave2Event = await AuditEvent.findOne({
        requestId: reqDoc._id,
        type: 'WAVE_DISPATCHED',
        'payload.waveNumber': 2
      }).exec();
      if (wave2Event) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const updated = await RequestModel.findById(reqDoc._id).exec();
    expect(updated).not.toBeNull();
    expect(updated?.currentWave).toBe(2);
    expect(updated?.scheduledWaveKey).toBe(`wave:${reqDoc._id.toString()}:2`);

    const events = await AuditEvent.find({
      requestId: reqDoc._id,
      type: 'WAVE_DISPATCHED'
    })
      .sort({ createdAt: 1 })
      .exec();

    const waveNumbers = events.map((e) => e.payload.waveNumber);
    expect(waveNumbers.filter((w) => w === 1)).toHaveLength(1);
    expect(waveNumbers.filter((w) => w === 2)).toHaveLength(1);
    expect(events).toHaveLength(2);
  });

  it('overdue expiry on boot transitions expired active requests to EXPIRED', async () => {
    const reqDoc = await createTestRequest({
      code: 'RS-REC003',
      state: 'OPEN',
      currentWave: 0,
      expiresAt: new Date(Date.now() - 5000)
    });

    resetWaveSchedulerForTests();
    const summary = await reconcileActiveRequests();

    expect(summary.expiredCount).toBeGreaterThanOrEqual(1);

    const updated = await RequestModel.findById(reqDoc._id).exec();
    expect(updated).not.toBeNull();
    expect(updated?.state).toBe('EXPIRED');
    expect(updated?.scheduledWaveKey).toBeUndefined();
    expect(updated?.scheduledExpiryKey).toBeUndefined();

    const expiredAudit = await AuditEvent.findOne({
      requestId: reqDoc._id,
      type: 'REQUEST_EXPIRED'
    }).exec();
    expect(expiredAudit).not.toBeNull();

    const keys = getScheduledJobKeys();
    expect(keys.expiryKeys).not.toContain(`expiry:${reqDoc._id.toString()}`);
  });

  it('GET /health returns 200 with { ok: true, uptime, redis: "disabled", mongo: "connected" }', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      ok: true,
      status: 'ok',
      redis: 'disabled',
      mongo: 'connected'
    });
    expect(typeof res.body.uptime).toBe('number');
    expect(res.body.uptime).toBeGreaterThanOrEqual(0);
  });
});
