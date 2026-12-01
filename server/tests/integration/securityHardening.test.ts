import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { NotificationModel } from '../../src/models/Notification.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { RequestModel } from '../../src/models/Request.js';
import { User } from '../../src/models/User.js';
import { cancelRequestTimers } from '../../src/services/waveService.js';
import { maskPhone } from '../../src/utils/phone.js';

describe('API Integration: Phase 6 Security Hardening, Validation & Rate Limiting', () => {
  const MONGODB_TEST_URI =
    process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';
  const TEST_IP = '198.51.100.166';

  const requesterPhone = '+919866100001';
  const adminPhone = '+919866100002';
  const targetBanPhone = '+919866100003';
  const testPhones = [requesterPhone, adminPhone, targetBanPhone];

  let requesterId = '';
  let requesterToken = '';
  let adminToken = '';
  let targetBanUserId = '';
  let existingRequestId = '';
  const existingRequestCode = 'RS-SEC001';
  const createdRequestIds: string[] = [];

  const validRequestPayload = {
    patient: {
      age: 34,
      gender: 'male',
      bloodGroup: 'O+'
    },
    unitsNeeded: 1,
    hospital: {
      name: 'Security Hardening General Hospital',
      address: 'Road No 12, Banjara Hills, Hyderabad',
      location: {
        type: 'Point',
        coordinates: [78.442, 17.415]
      }
    },
    urgency: 'urgent',
    exactMatchOnly: false
  };

  function signAccessToken(userId: string, role: 'requester' | 'donor' | 'admin'): string {
    return jwt.sign({ userId, role }, env.jwtAccessSecret, { expiresIn: '15m' });
  }

  async function cleanupTestData(): Promise<void> {
    for (const id of createdRequestIds) {
      cancelRequestTimers(id);
    }
    if (existingRequestId) {
      cancelRequestTimers(existingRequestId);
    }

    const users = await User.find({ phone: { $in: testPhones } }).select('_id');
    const userIds = users.map((u) => u._id);
    const rateLimitKeys = [
      ...userIds.map((id) => `req:create:${id.toString()}`),
      `req:create:${TEST_IP}`,
      `otp:ip:${TEST_IP}`
    ];

    const allReqIds = [...createdRequestIds, ...(existingRequestId ? [existingRequestId] : [])];

    await Promise.all([
      RateLimitBucket.deleteMany({ key: { $in: rateLimitKeys } }),
      NotificationModel.deleteMany({ requestId: { $in: allReqIds } }),
      AuditEvent.deleteMany({
        $or: [
          { requestId: { $in: allReqIds } },
          { actor: { $in: userIds.map((id) => id.toString()) } }
        ]
      }),
      RequestModel.deleteMany({
        $or: [{ _id: { $in: allReqIds } }, { requesterId: { $in: userIds } }]
      }),
      User.deleteMany({ phone: { $in: testPhones } })
    ]);
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await cleanupTestData();

    const [requester, admin, target] = await User.create([
      {
        phone: requesterPhone,
        name: 'Security Test Requester',
        role: 'requester',
        status: 'active'
      },
      {
        phone: adminPhone,
        name: 'Security Test Admin',
        role: 'admin',
        status: 'active'
      },
      {
        phone: targetBanPhone,
        name: 'Target Abuse User',
        role: 'requester',
        status: 'active'
      }
    ]);

    requesterId = requester._id.toString();
    requesterToken = signAccessToken(requesterId, 'requester');
    adminToken = signAccessToken(admin._id.toString(), 'admin');
    targetBanUserId = target._id.toString();

    const existingReq = await RequestModel.create({
      code: existingRequestCode,
      requesterId: requester._id,
      patient: { age: 40, gender: 'female', bloodGroup: 'A+' },
      unitsNeeded: 1,
      unitsConfirmed: 0,
      hospital: {
        name: 'Validation Check Hospital',
        address: 'Jubilee Hills, Hyderabad',
        location: { type: 'Point', coordinates: [78.41, 17.43] }
      },
      urgency: 'urgent',
      compatibleGroups: ['A+', 'A-', 'O+', 'O-'],
      state: 'OPEN',
      currentWave: 0,
      radiusKm: 5,
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000)
    });
    existingRequestId = existingReq._id.toString();
  });

  afterAll(async () => {
    await cleanupTestData();
    await mongoose.disconnect();
  });

  describe('1. NoSQL Injection Sanitization', () => {
    it('rejects MongoDB $-operator objects in JSON body on /auth/otp/send with 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP)
        .send({ phone: { $gt: '' } });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects top-level $-operator keys in JSON body on /requests/:id/accept with 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post(`/api/v1/requests/${existingRequestId}/accept`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ $ne: null });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects nested $-operator keys in JSON body on /requests/:id/report with 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post(`/api/v1/requests/${existingRequestId}/report`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: { $ne: null } });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('rejects $-operator query parameters (?code[$ne]=1 and ?includeDemo[$gt]=a) with 400 VALIDATION_ERROR', async () => {
      const publicReqRes = await request(app)
        .get(`/api/v1/requests/${existingRequestCode}?code[$ne]=1`)
        .set('X-Forwarded-For', TEST_IP);

      expect(publicReqRes.status).toBe(400);
      expect(publicReqRes.body.success).toBe(false);
      expect(publicReqRes.body.code).toBe('VALIDATION_ERROR');

      const adminReqRes = await request(app)
        .get('/api/v1/admin/requests?includeDemo[$gt]=a')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Forwarded-For', TEST_IP);

      expect(adminReqRes.status).toBe(400);
      expect(adminReqRes.body.success).toBe(false);
      expect(adminReqRes.body.code).toBe('VALIDATION_ERROR');
    });
  });

  describe('2. Zod Validation Coverage across previously unvalidated routes', () => {
    it('returns 400 VALIDATION_ERROR with issues for invalid ID or malformed body on POST /api/v1/requests/:id/report', async () => {
      const invalidIdRes = await request(app)
        .post('/api/v1/requests/not-a-valid-id/report')
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: 'Suspicious duplicate request' });

      expect(invalidIdRes.status).toBe(400);
      expect(invalidIdRes.body.success).toBe(false);
      expect(invalidIdRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(invalidIdRes.body.issues)).toBe(true);
      expect(invalidIdRes.body.issues.length).toBeGreaterThan(0);

      const badBodyRes = await request(app)
        .post(`/api/v1/requests/${existingRequestId}/report`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: 'ab' });

      expect(badBodyRes.status).toBe(400);
      expect(badBodyRes.body.success).toBe(false);
      expect(badBodyRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(badBodyRes.body.issues)).toBe(true);
      expect(badBodyRes.body.issues.length).toBeGreaterThan(0);
    });

    it('returns 400 VALIDATION_ERROR with issues for invalid ID or malformed body on POST /api/v1/requests/:id/close', async () => {
      const invalidIdRes = await request(app)
        .post('/api/v1/requests/bad-object-id/close')
        .set('Authorization', `Bearer ${requesterToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ state: 'CANCELLED' });

      expect(invalidIdRes.status).toBe(400);
      expect(invalidIdRes.body.success).toBe(false);
      expect(invalidIdRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(invalidIdRes.body.issues)).toBe(true);
      expect(invalidIdRes.body.issues.length).toBeGreaterThan(0);

      const badBodyRes = await request(app)
        .post(`/api/v1/requests/${existingRequestId}/close`)
        .set('Authorization', `Bearer ${requesterToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ state: 'INVALID_TERMINAL_STATE' });

      expect(badBodyRes.status).toBe(400);
      expect(badBodyRes.body.success).toBe(false);
      expect(badBodyRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(badBodyRes.body.issues)).toBe(true);
      expect(badBodyRes.body.issues.length).toBeGreaterThan(0);
    });

    it('returns 400 VALIDATION_ERROR with issues for invalid ObjectId or malformed body on POST /api/v1/admin/users/:id/ban', async () => {
      const invalidIdRes = await request(app)
        .post('/api/v1/admin/users/not-an-object-id/ban')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: 'Spam behavior' });

      expect(invalidIdRes.status).toBe(400);
      expect(invalidIdRes.body.success).toBe(false);
      expect(invalidIdRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(invalidIdRes.body.issues)).toBe(true);
      expect(invalidIdRes.body.issues.length).toBeGreaterThan(0);

      const badBodyRes = await request(app)
        .post(`/api/v1/admin/users/${targetBanUserId}/ban`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: 'x', unknownField: true });

      expect(badBodyRes.status).toBe(400);
      expect(badBodyRes.body.success).toBe(false);
      expect(badBodyRes.body.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(badBodyRes.body.issues)).toBe(true);
      expect(badBodyRes.body.issues.length).toBeGreaterThan(0);
    });
  });

  describe('3. Request Creation Rate Limiter', () => {
    it('allows up to 10 requests per hour and returns 429 REQUEST_RATE_LIMITED with retryAfterSeconds on the 11th', async () => {
      for (let i = 0; i < 10; i += 1) {
        const res = await request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${requesterToken}`)
          .set('X-Forwarded-For', TEST_IP)
          .send(validRequestPayload);

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        const createdId = res.body.request?._id;
        if (createdId) {
          createdRequestIds.push(createdId);
          cancelRequestTimers(createdId);
        }
      }

      const limitedRes = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${requesterToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send(validRequestPayload);

      expect(limitedRes.status).toBe(429);
      expect(limitedRes.body.success).toBe(false);
      expect(limitedRes.body.code).toBe('REQUEST_RATE_LIMITED');
      expect(typeof limitedRes.body.retryAfterSeconds).toBe('number');
      expect(limitedRes.body.retryAfterSeconds).toBeGreaterThan(0);
    });
  });

  describe('4. Helmet Security Headers & Consistent Error Format', () => {
    it('sets Helmet security headers on responses', async () => {
      const res = await request(app).get('/health');

      expect(res.status).toBe(200);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['x-frame-options']).toBeDefined();
      expect(res.headers['x-dns-prefetch-control']).toBeDefined();
    });

    it('returns 400 INVALID_JSON with consistent error envelope on malformed JSON body', async () => {
      const res = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP)
        .set('Content-Type', 'application/json')
        .send('{"phone": ');

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        code: 'INVALID_JSON',
        error: expect.any(String)
      });
    });
  });

  describe('5. No Raw Phone / PII Leak in Admin Ban Response', () => {
    it('masks the banned user phone in POST /api/v1/admin/users/:id/ban response message', async () => {
      const res = await request(app)
        .post(`/api/v1/admin/users/${targetBanUserId}/ban`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Forwarded-For', TEST_IP)
        .send({ reason: 'Repeated fraudulent emergency requests' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toContain('•••••');
      expect(res.body.message).toBe(`User ${maskPhone(targetBanPhone)} has been banned.`);
      expect(res.body.message).not.toContain(targetBanPhone);
      expect(res.body.message).not.toContain(targetBanPhone.replace('+91', ''));

      const updatedTarget = await User.findById(targetBanUserId).lean();
      expect(updatedTarget?.status).toBe('banned');
    });
  });
});
