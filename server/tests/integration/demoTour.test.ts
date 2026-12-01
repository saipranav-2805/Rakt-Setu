import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { Acceptance } from '../../src/models/Acceptance.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { Donor } from '../../src/models/Donor.js';
import { NotificationModel } from '../../src/models/Notification.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { RequestModel } from '../../src/models/Request.js';
import { User } from '../../src/models/User.js';
import { appendAuditEvent, verifyAuditChain } from '../../src/services/audit/hashChain.js';
import {
  INotificationProvider,
  getMockNotificationProvider,
  setNotificationProvider
} from '../../src/services/notifications/index.js';
import { resetWaveSchedulerForTests } from '../../src/services/waveService.js';

describe('API Integration: Interactive Demo Tour, Isolation & Scripted Progression', () => {
  const MONGODB_TEST_URI =
    process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';

  const originalEnv = {
    DEMO_ENABLED: process.env.DEMO_ENABLED,
    DEMO_MODE: process.env.DEMO_MODE,
    DEMO_WAVE_SECONDS: process.env.DEMO_WAVE_SECONDS,
    DEMO_MAX_CONCURRENT_SCENARIOS: process.env.DEMO_MAX_CONCURRENT_SCENARIOS
  };

  const TEST_PHONES = [
    '+919822500001',
    '+919822500002',
    '+919822500003',
    '+919822500004'
  ];
  const TEST_REQUEST_CODES = ['RS-DTEST1', 'RS-DTEST2'];
  const RATE_LIMIT_TEST_IP = '203.0.113.77';

  function restoreEnv(): void {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }

  function signAccessToken(payload: { userId: string; role: string }): string {
    return jwt.sign(payload, env.jwtAccessSecret, { expiresIn: '15m' });
  }

  async function cleanupTestData(): Promise<void> {
    const [testUsers, testRequests] = await Promise.all([
      User.find({ phone: { $in: TEST_PHONES } }).select('_id'),
      RequestModel.find({
        $or: [{ isDemo: true }, { code: { $in: TEST_REQUEST_CODES } }]
      }).select('_id')
    ]);

    const userIds = testUsers.map((u) => u._id);
    const requestIds = testRequests.map((r) => r._id);

    await Promise.all([
      Acceptance.deleteMany({
        $or: [{ isDemo: true }, ...(requestIds.length > 0 ? [{ requestId: { $in: requestIds } }] : [])]
      }),
      NotificationModel.deleteMany({
        $or: [{ isDemo: true }, ...(requestIds.length > 0 ? [{ requestId: { $in: requestIds } }] : [])]
      }),
      AuditEvent.deleteMany({
        $or: [
          { isDemo: true },
          ...(requestIds.length > 0 ? [{ requestId: { $in: requestIds } }] : []),
          { actor: 'demo-test-prod-probe' }
        ]
      }),
      RequestModel.deleteMany({
        $or: [{ isDemo: true }, { code: { $in: TEST_REQUEST_CODES } }]
      }),
      User.deleteMany({
        $or: [{ isDemo: true }, { phone: { $in: TEST_PHONES } }]
      }),
      ...(userIds.length > 0 ? [Donor.deleteMany({ userId: { $in: userIds } })] : []),
      RateLimitBucket.deleteMany({ key: { $regex: '^demo:ip:' } })
    ]);
  }

  async function pollUntil<T>(
    fn: () => Promise<T>,
    predicate: (value: T) => boolean,
    timeoutMs = 12000,
    intervalMs = 100
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    let latest = await fn();
    while (!predicate(latest) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      latest = await fn();
    }
    return latest;
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await Promise.all([
      User.createIndexes(),
      Donor.createIndexes(),
      RequestModel.createIndexes(),
      Acceptance.createIndexes(),
      NotificationModel.createIndexes(),
      AuditEvent.createIndexes()
    ]);
    await cleanupTestData();
  });

  beforeEach(() => {
    resetWaveSchedulerForTests();
    setNotificationProvider(null);
    process.env.DEMO_ENABLED = 'true';
    process.env.DEMO_MODE = 'false';
    process.env.DEMO_WAVE_SECONDS = '1';
    process.env.DEMO_MAX_CONCURRENT_SCENARIOS = '10';
  });

  afterEach(async () => {
    resetWaveSchedulerForTests();
    setNotificationProvider(null);
    restoreEnv();
    await cleanupTestData();
  });

  afterAll(async () => {
    resetWaveSchedulerForTests();
    setNotificationProvider(null);
    restoreEnv();
    await cleanupTestData();
    await mongoose.disconnect();
  });

  describe('1. Feature Gate', () => {
    it('POST /api/v1/demo/session returns 404 when DEMO_ENABLED=false and DEMO_MODE=false', async () => {
      process.env.DEMO_ENABLED = 'false';
      process.env.DEMO_MODE = 'false';

      const res = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.10')
        .send({});

      expect([403, 404]).toContain(res.status);
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    });
  });

  describe('2. Session Creation, Limits, Security Isolation & TTL Indexes', () => {
    it('creates an ephemeral demo User with reserved synthetic phone, ~24h TTL, and scoped JWT', async () => {
      const beforeMs = Date.now();
      const res = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.11')
        .send({});

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.scenarioId).toMatch(/^demo_[a-f0-9]+$/);
      expect(typeof res.body.accessToken).toBe('string');

      const decoded = jwt.verify(res.body.accessToken, env.jwtAccessSecret) as {
        userId: string;
        role: string;
        demo?: boolean;
        scenarioId?: string;
      };
      expect(decoded.demo).toBe(true);
      expect(decoded.scenarioId).toBe(res.body.scenarioId);

      const user = await User.findById(decoded.userId).lean();
      expect(user).not.toBeNull();
      expect(user!.isDemo).toBe(true);
      expect(user!.demoScenarioId).toBe(res.body.scenarioId);
      expect(user!.phone).toMatch(/^\+910099\d{8}$/);
      expect(user!.demoExpiresAt).toBeDefined();

      const ttlDeltaMs = new Date(user!.demoExpiresAt!).getTime() - beforeMs;
      expect(ttlDeltaMs).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(ttlDeltaMs).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
    });

    it('enforces demo session IP rate limit (10/hour) with 429 on the 11th request', async () => {
      for (let i = 0; i < 10; i++) {
        const okRes = await request(app)
          .post('/api/v1/demo/session')
          .set('X-Forwarded-For', RATE_LIMIT_TEST_IP)
          .send({});
        expect(okRes.status).toBe(201);
      }

      const limitedRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', RATE_LIMIT_TEST_IP)
        .send({});

      expect(limitedRes.status).toBe(429);
      expect(limitedRes.body.success).toBe(false);
      expect(limitedRes.body.code).toBe('DEMO_RATE_LIMITED');
    });

    it('enforces DEMO_MAX_CONCURRENT_SCENARIOS cap with 429', async () => {
      process.env.DEMO_MAX_CONCURRENT_SCENARIOS = '2';

      const ownerUser = await User.create({
        phone: TEST_PHONES[0],
        name: 'Cap Test Owner',
        role: 'requester',
        status: 'active',
        isDemo: true,
        demoScenarioId: 'demo_cap_owner',
        demoExpiresAt: new Date(Date.now() + 3_600_000)
      });

      await RequestModel.create([
        {
          code: 'DM-CAP001',
          requesterId: ownerUser._id,
          patient: { age: 30, gender: 'male', bloodGroup: 'B+' },
          unitsNeeded: 1,
          unitsConfirmed: 0,
          hospital: {
            name: 'Apollo Demo Cap 1',
            address: 'Jubilee Hills, Hyderabad',
            location: { type: 'Point', coordinates: [78.411, 17.432] }
          },
          urgency: 'critical',
          compatibleGroups: ['B+', 'B-', 'O+', 'O-'],
          state: 'MATCHING',
          currentWave: 1,
          radiusKm: 5,
          expiresAt: new Date(Date.now() + 3_600_000),
          isDemo: true,
          demoScenarioId: 'demo_cap_1',
          demoExpiresAt: new Date(Date.now() + 3_600_000)
        },
        {
          code: 'DM-CAP002',
          requesterId: ownerUser._id,
          patient: { age: 31, gender: 'female', bloodGroup: 'B+' },
          unitsNeeded: 1,
          unitsConfirmed: 0,
          hospital: {
            name: 'Apollo Demo Cap 2',
            address: 'Jubilee Hills, Hyderabad',
            location: { type: 'Point', coordinates: [78.411, 17.432] }
          },
          urgency: 'critical',
          compatibleGroups: ['B+', 'B-', 'O+', 'O-'],
          state: 'OPEN',
          currentWave: 0,
          radiusKm: 5,
          expiresAt: new Date(Date.now() + 3_600_000),
          isDemo: true,
          demoScenarioId: 'demo_cap_2',
          demoExpiresAt: new Date(Date.now() + 3_600_000)
        }
      ]);

      const cappedRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.12')
        .send({});

      expect(cappedRes.status).toBe(429);
      expect(cappedRes.body.success).toBe(false);
      expect(cappedRes.body.code).toBe('DEMO_CONCURRENCY_LIMIT');
    });

    it('blocks Demo JWT from admin/production mutation routes and hides real unlocked donor phones', async () => {
      const sessionRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.13')
        .send({});
      expect(sessionRes.status).toBe(201);
      const demoToken = sessionRes.body.accessToken as string;
      const scenarioId = sessionRes.body.scenarioId as string;

      // 1. Admin queue blocked
      const adminRes = await request(app)
        .get('/api/v1/admin/requests')
        .set('Authorization', `Bearer ${demoToken}`);
      expect(adminRes.status).toBe(403);

      // 2. Production request creation blocked
      const createReqRes = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${demoToken}`)
        .send({
          patient: { age: 40, gender: 'male', bloodGroup: 'O+' },
          unitsNeeded: 1,
          hospital: {
            name: 'Apollo Jubilee Hills',
            address: 'Road No 72, Jubilee Hills, Hyderabad',
            location: { type: 'Point', coordinates: [78.411, 17.432] }
          },
          urgency: 'critical'
        });
      expect(createReqRes.status).toBe(403);

      // 3. Donor registration blocked
      const donorRegRes = await request(app)
        .post('/api/v1/donors')
        .set('Authorization', `Bearer ${demoToken}`)
        .send({
          bloodGroup: 'O+',
          gender: 'male',
          dob: '1995-05-15',
          weightKg: 70,
          location: { type: 'Point', coordinates: [78.411, 17.432] },
          city: 'Hyderabad',
          pincode: '500033',
          maxTravelKm: 15,
          consent: {
            contact: true,
            whatsapp: true,
            version: '1.0'
          }
        });
      expect(donorRegRes.status).toBe(403);

      // 4. Cross-scenario demo access blocked
      const crossScenarioRes = await request(app)
        .get(`/api/v1/demo/scenarios/${scenarioId}_other/state`)
        .set('Authorization', `Bearer ${demoToken}`);
      expect(crossScenarioRes.status).toBe(403);

      // 5. Real request contact details remain masked for demo JWT
      const realRequester = await User.create({
        phone: TEST_PHONES[1],
        name: 'Real Requester',
        role: 'requester',
        status: 'active',
        phoneVerifiedAt: new Date()
      });
      const realDonorUser = await User.create({
        phone: TEST_PHONES[2],
        name: 'Real Donor',
        role: 'donor',
        status: 'active',
        phoneVerifiedAt: new Date()
      });
      const realDonor = await Donor.create({
        userId: realDonorUser._id,
        bloodGroup: 'O+',
        gender: 'male',
        dob: new Date('1994-01-01'),
        weightKg: 70,
        location: { type: 'Point', coordinates: [78.42, 17.43] },
        city: 'Hyderabad',
        pincode: '500033',
        maxTravelKm: 15,
        nextEligibleAt: new Date(Date.now() - 86_400_000),
        availability: 'available',
        consent: { contact: true, whatsapp: true, version: '1.0', at: new Date() },
        isSeeded: false
      });

      const realRequest = await RequestModel.create({
        code: 'RS-DTEST1',
        requesterId: realRequester._id,
        patient: { age: 35, gender: 'female', bloodGroup: 'O+' },
        unitsNeeded: 1,
        unitsConfirmed: 1,
        hospital: {
          name: 'Real Hospital',
          address: 'Banjara Hills, Hyderabad',
          location: { type: 'Point', coordinates: [78.411, 17.432] }
        },
        urgency: 'critical',
        compatibleGroups: ['O+', 'O-'],
        state: 'FULFILLED',
        currentWave: 1,
        radiusKm: 5,
        expiresAt: new Date(Date.now() + 3_600_000),
        isDemo: false
      });

      await Acceptance.create({
        requestId: realRequest._id,
        donorId: realDonor._id,
        status: 'ACCEPTED',
        screeningAnswers: { feelingWell: true, noFever: true, noMeds: true, weightOk: true },
        isDemo: false
      });

      const realRequesterToken = signAccessToken({
        userId: String(realRequester._id),
        role: 'requester'
      });
      const requesterView = await request(app)
        .get('/api/v1/requests/RS-DTEST1')
        .set('Authorization', `Bearer ${realRequesterToken}`);
      expect(requesterView.status).toBe(200);
      expect(requesterView.body.request.acceptances[0].contactUnlocked).toBe(true);
      expect(requesterView.body.request.acceptances[0].phone).toBe(TEST_PHONES[2]);

      const demoView = await request(app)
        .get('/api/v1/requests/RS-DTEST1')
        .set('Authorization', `Bearer ${demoToken}`);
      expect(demoView.status).toBe(200);
      expect(demoView.body.request.isDemo).toBe(false);
      expect(demoView.body.request.acceptances[0].contactUnlocked).toBe(false);
      expect(demoView.body.request.acceptances[0].phone).toBeUndefined();
    });

    it('ensures TTL index on demoExpiresAt (expireAfterSeconds: 0) exists on all 5 demo-scoped models', async () => {
      const models = [
        { name: 'User', model: User },
        { name: 'RequestModel', model: RequestModel },
        { name: 'Acceptance', model: Acceptance },
        { name: 'NotificationModel', model: NotificationModel },
        { name: 'AuditEvent', model: AuditEvent }
      ];

      for (const entry of models) {
        const indexes = await entry.model.collection.indexes();
        const ttlIndex = indexes.find(
          (idx) => idx.key && idx.key.demoExpiresAt === 1 && idx.expireAfterSeconds === 0
        );
        expect(ttlIndex, `Missing demoExpiresAt TTL index on ${entry.name}`).toBeDefined();
      }
    });
  });

  describe('3. Admin Queue Filtering & Real-Provider Isolation', () => {
    it('excludes demo requests from GET /api/v1/admin/requests by default and shows them with includeDemo/demoOnly', async () => {
      const adminUser = await User.create({
        phone: TEST_PHONES[3],
        name: 'Admin User',
        role: 'admin',
        status: 'active',
        phoneVerifiedAt: new Date()
      });
      const adminToken = signAccessToken({
        userId: String(adminUser._id),
        role: 'admin'
      });

      await RequestModel.create({
        code: 'RS-DTEST2',
        requesterId: adminUser._id,
        patient: { age: 52, gender: 'male', bloodGroup: 'A+' },
        unitsNeeded: 1,
        unitsConfirmed: 0,
        hospital: {
          name: 'Flagged Real Hospital',
          address: 'Somajiguda, Hyderabad',
          location: { type: 'Point', coordinates: [78.458, 17.425] }
        },
        urgency: 'urgent',
        compatibleGroups: ['A+', 'A-', 'O+', 'O-'],
        state: 'VERIFYING',
        riskScore: 80,
        currentWave: 0,
        radiusKm: 5,
        expiresAt: new Date(Date.now() + 3_600_000),
        isDemo: false
      });

      const sessionRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.14')
        .send({});
      expect(sessionRes.status).toBe(201);
      const demoToken = sessionRes.body.accessToken as string;
      const scenarioId = sessionRes.body.scenarioId as string;

      const startRes = await request(app)
        .post(`/api/v1/demo/scenarios/${scenarioId}/start`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({});
      expect(startRes.status).toBe(201);
      expect(startRes.body.request.isDemo).toBe(true);

      // Flag the demo request so it matches admin moderation queue criteria
      await RequestModel.updateOne(
        { _id: startRes.body.request.id },
        { $set: { riskScore: 85 } }
      );

      // Default: real only
      const defaultRes = await request(app)
        .get('/api/v1/admin/requests')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(defaultRes.status).toBe(200);
      const defaultCodes = defaultRes.body.requests.map((r: any) => r.code);
      expect(defaultCodes).toContain('RS-DTEST2');
      expect(defaultCodes).not.toContain(startRes.body.request.code);
      expect(defaultRes.body.requests.every((r: any) => r.isDemo !== true)).toBe(true);

      // includeDemo=true: both real and demo
      const includeRes = await request(app)
        .get('/api/v1/admin/requests?includeDemo=true')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(includeRes.status).toBe(200);
      const includeCodes = includeRes.body.requests.map((r: any) => r.code);
      expect(includeCodes).toContain('RS-DTEST2');
      expect(includeCodes).toContain(startRes.body.request.code);

      // demoOnly=true: demo only
      const demoOnlyRes = await request(app)
        .get('/api/v1/admin/requests?demoOnly=true')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(demoOnlyRes.status).toBe(200);
      const demoOnlyCodes = demoOnlyRes.body.requests.map((r: any) => r.code);
      expect(demoOnlyCodes).toContain(startRes.body.request.code);
      expect(demoOnlyCodes).not.toContain('RS-DTEST2');
      expect(demoOnlyRes.body.requests.every((r: any) => r.isDemo === true)).toBe(true);
    });

    it('never calls injected real INotificationProvider during demo scenario execution (MockProvider only)', async () => {
      const spyProvider: INotificationProvider = {
        sendBloodRequestAlert: vi.fn(async () => ({
          success: true,
          provider: 'spy_real_provider',
          providerMessageId: 'spy_1'
        })),
        sendWaitlistAlert: vi.fn(async () => ({
          success: true,
          provider: 'spy_real_provider',
          providerMessageId: 'spy_2'
        })),
        sendPromotionAlert: vi.fn(async () => ({
          success: true,
          provider: 'spy_real_provider',
          providerMessageId: 'spy_3'
        }))
      };
      setNotificationProvider(spyProvider);
      const mockProvider = getMockNotificationProvider();
      mockProvider.clear();

      const sessionRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.15')
        .send({});
      expect(sessionRes.status).toBe(201);
      const demoToken = sessionRes.body.accessToken as string;
      const scenarioId = sessionRes.body.scenarioId as string;

      const startRes = await request(app)
        .post(`/api/v1/demo/scenarios/${scenarioId}/start`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({});
      expect(startRes.status).toBe(201);
      const requestId = startRes.body.request.id as string;

      const finalStateRes = await pollUntil(
        async () =>
          request(app)
            .get(`/api/v1/demo/scenarios/${scenarioId}/state`)
            .set('Authorization', `Bearer ${demoToken}`),
        (res) => res.status === 200 && res.body.request?.state === 'FULFILLED'
      );

      expect(finalStateRes.status).toBe(200);
      expect(finalStateRes.body.request.state).toBe('FULFILLED');

      expect(spyProvider.sendBloodRequestAlert).not.toHaveBeenCalled();
      expect(spyProvider.sendWaitlistAlert).not.toHaveBeenCalled();
      expect(spyProvider.sendPromotionAlert).not.toHaveBeenCalled();
      expect(mockProvider.dispatched.length).toBeGreaterThanOrEqual(10);

      const notifications = await NotificationModel.find({ requestId }).lean();
      expect(notifications.length).toBeGreaterThanOrEqual(10);
      expect(
        notifications.every(
          (n) =>
            n.isDemo === true &&
            typeof n.providerMessageId === 'string' &&
            n.providerMessageId.startsWith('mock_')
        )
      ).toBe(true);
    });
  });

  describe('4. Full Scripted Scenario Progression & Isolated Audit Chain', () => {
    it('progresses Wave 1 -> Wave 2 -> FULFILLED (2 ACCEPTED, >=2 WAITLISTED), recovers state, and verifies demo chain without breaking prod chain', async () => {
      // Clear any orphaned prod audit events left by earlier test files so we can verify an unbroken prod chain
      await AuditEvent.deleteMany({ chainScope: 'prod' });

      const prodBefore = await appendAuditEvent({
        actor: 'demo-test-prod-probe',
        type: 'PROD_PROBE_BEFORE',
        payload: { step: 1 }
      });

      const sessionRes = await request(app)
        .post('/api/v1/demo/session')
        .set('X-Forwarded-For', '198.51.100.16')
        .send({});
      expect(sessionRes.status).toBe(201);
      const demoToken = sessionRes.body.accessToken as string;
      const scenarioId = sessionRes.body.scenarioId as string;

      const startRes = await request(app)
        .post(`/api/v1/demo/scenarios/${scenarioId}/start`)
        .set('Authorization', `Bearer ${demoToken}`)
        .send({});
      expect(startRes.status).toBe(201);
      expect(startRes.body.success).toBe(true);
      expect(startRes.body.request.isDemo).toBe(true);
      expect(startRes.body.request.patient.bloodGroup).toBe('B+');
      expect(startRes.body.request.unitsNeeded).toBe(2);
      expect(startRes.body.request.hospital.name).toContain('Apollo');
      expect(startRes.body.request.hospital.location.coordinates).toEqual([78.411, 17.432]);
      const requestId = startRes.body.request.id as string;

      // Poll scenario state until Wave 1 -> Wave 2 -> FULFILLED completes
      const finalStateRes = await pollUntil(
        async () =>
          request(app)
            .get(`/api/v1/demo/scenarios/${scenarioId}/state`)
            .set('Authorization', `Bearer ${demoToken}`),
        (res) => res.status === 200 && res.body.request?.state === 'FULFILLED'
      );

      expect(finalStateRes.status).toBe(200);
      const stateBody = finalStateRes.body;
      expect(stateBody.success).toBe(true);
      expect(stateBody.request.state).toBe('FULFILLED');
      expect(stateBody.request.unitsConfirmed).toBe(2);
      expect(stateBody.request.currentWave).toBe(2);

      // Wave 1 (5 km) ran with declines/no-response and escalated to Wave 2 (15 km)
      expect(stateBody.waves).toHaveLength(2);
      expect(stateBody.waves[0].wave).toBe(1);
      expect(stateBody.waves[0].radiusKm).toBe(5);
      expect(stateBody.waves[0].notifiedCount).toBeGreaterThanOrEqual(3);
      expect(stateBody.waves[1].wave).toBe(2);
      expect(stateBody.waves[1].radiusKm).toBe(15);
      expect(stateBody.waves[1].notifiedCount).toBeGreaterThanOrEqual(7);

      const wave1Notifs = stateBody.notifications.filter((n: any) => n.wave === 1);
      expect(wave1Notifs.some((n: any) => n.response === 'DECLINED')).toBe(true);
      expect(wave1Notifs.some((n: any) => n.response === 'ACCEPTED')).toBe(false);

      // State recovery assertions: rankedCandidates, notifications, acceptances, events
      expect(stateBody.rankedCandidates.length).toBeGreaterThan(0);
      expect(stateBody.rankedCandidates[0].breakdown).toBeDefined();
      expect(stateBody.notifications.length).toBeGreaterThanOrEqual(10);
      expect(stateBody.auditEvents.length).toBeGreaterThan(0);
      expect(
        stateBody.auditEvents.every((evt: any) => evt.chainScope === `demo:${scenarioId}`)
      ).toBe(true);

      // Verify Acceptance collection counts: exactly 2 ACCEPTED and >= 2 WAITLISTED
      const dbAcceptances = await Acceptance.find({ requestId }).lean();
      const acceptedDocs = dbAcceptances.filter((a) => a.status === 'ACCEPTED');
      const waitlistedDocs = dbAcceptances.filter((a) => a.status === 'WAITLISTED');
      expect(acceptedDocs).toHaveLength(2);
      expect(waitlistedDocs.length).toBeGreaterThanOrEqual(2);
      expect(dbAcceptances.every((a) => a.isDemo === true && a.demoScenarioId === scenarioId)).toBe(
        true
      );

      const stateAccepted = stateBody.acceptances.filter((a: any) => a.status === 'ACCEPTED');
      const stateWaitlisted = stateBody.acceptances.filter((a: any) => a.status === 'WAITLISTED');
      expect(stateAccepted).toHaveLength(2);
      expect(stateWaitlisted.length).toBeGreaterThanOrEqual(2);
      expect(stateAccepted.every((a: any) => a.contactUnlocked === true && typeof a.phone === 'string')).toBe(
        true
      );
      expect(stateWaitlisted.every((a: any) => a.contactUnlocked === false && a.phone === undefined)).toBe(
        true
      );

      // Verify demo audit hash chain via endpoint
      const auditVerifyRes = await request(app)
        .get(`/api/v1/demo/scenarios/${scenarioId}/audit-verify`)
        .set('Authorization', `Bearer ${demoToken}`);
      expect(auditVerifyRes.status).toBe(200);
      expect(auditVerifyRes.body).toMatchObject({
        success: true,
        valid: true
      });
      expect(auditVerifyRes.body.count).toBeGreaterThanOrEqual(4);

      // Verify prod chain remains strictly isolated and unbroken even after demo events expire/delete
      const prodAfter = await appendAuditEvent({
        actor: 'demo-test-prod-probe',
        type: 'PROD_PROBE_AFTER',
        payload: { step: 2 }
      });
      expect(prodAfter.chainScope).toBe('prod');
      expect(prodAfter.prevHash).toBe(prodBefore.hash);

      await AuditEvent.deleteMany({ demoScenarioId: scenarioId });
      const prodVerification = await verifyAuditChain('prod');
      expect(prodVerification).toEqual({ valid: true, count: 2 });
    });
  });
});
