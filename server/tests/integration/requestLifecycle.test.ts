import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { app } from '../../src/app.js';
import { User } from '../../src/models/User.js';
import { Donor } from '../../src/models/Donor.js';
import { RequestModel } from '../../src/models/Request.js';
import { Acceptance } from '../../src/models/Acceptance.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { NotificationModel } from '../../src/models/Notification.js';
import { signRespondToken } from '../../src/services/acceptance/respondToken.js';
import { OtpChallenge } from '../../src/models/OtpChallenge.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { cancelRequestTimers } from '../../src/services/waveService.js';
import { OtpSender, setOtpSender } from '../../src/services/notifications/index.js';

describe('API Integration: End-to-End Request Lifecycle & Business Rules', () => {
  const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';

  let requesterToken: string;
  let requesterId: string;
  let donorToken: string;
  let donorId: string;
  let createdRequestCode: string;
  let createdRequestId: string;

  const requesterPhone = '+919988776655';
  const donorPhone = '+919988776656';
  const secondDonorPhone = '+919988776657';
  const testPhones = [requesterPhone, donorPhone, secondDonorPhone];
  const TEST_IP = '198.51.100.55';

  const dispatchedOtps = new Map<string, string>();
  const otpSpy: OtpSender = {
    name: 'console',
    async send(phoneE164, code) {
      dispatchedOtps.set(phoneE164, code);
      return { providerMessageId: `lifecycle_${Date.now()}` };
    }
  };

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    setOtpSender(otpSpy);

    // Clean up test users, OTP state, rate-limit buckets, and requests
    const existingUsers = await User.find({ phone: { $in: testPhones } }).select('_id');
    const existingUserIds = existingUsers.map((u) => u._id.toString());
    await Promise.all([
      User.deleteMany({ phone: { $in: testPhones } }),
      OtpChallenge.deleteMany({ phone: { $in: testPhones } }),
      RateLimitBucket.deleteMany({
        key: {
          $in: [
            ...testPhones.map((p) => `otp:phone:${p}`),
            `otp:ip:${TEST_IP}`,
            'otp:ip:::ffff:127.0.0.1',
            'otp:ip:127.0.0.1',
            `req:create:ip:${TEST_IP}`,
            ...existingUserIds.map((uid) => `req:create:user:${uid}`)
          ]
        }
      }),
      RequestModel.deleteMany({ code: /^RS-TEST/ })
    ]);
  });

  afterAll(async () => {
    setOtpSender(null);
    // Teardown
    const testUsers = await User.find({ phone: { $in: testPhones } }).select('_id');
    const userIds = testUsers.map((u) => u._id);

    await Promise.all([
      User.deleteMany({ _id: { $in: userIds } }),
      Donor.deleteMany({ userId: { $in: userIds } }),
      OtpChallenge.deleteMany({ phone: { $in: testPhones } }),
      RateLimitBucket.deleteMany({
        key: {
          $in: [
            ...testPhones.map((p) => `otp:phone:${p}`),
            `otp:ip:${TEST_IP}`,
            `req:create:ip:${TEST_IP}`,
            ...userIds.map((uid) => `req:create:user:${uid.toString()}`)
          ]
        }
      }),
      RequestModel.deleteMany({ code: /^RS-TEST/ }),
      Acceptance.deleteMany({ requestId: { $in: [createdRequestId] } }),
      NotificationModel.deleteMany({ requestId: { $in: [createdRequestId] } })
    ]);
    await mongoose.disconnect();
  });

  describe('1. Health & Reference Endpoints', () => {
    it('GET /health returns 200 OK', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });

    it('GET /api/v1/geo/reverse requires coordinates', async () => {
      const res = await request(app).get('/api/v1/geo/reverse');
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('GET /api/v1/geo/reverse returns the city and pincode for a point', async () => {
      const fetchStub = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ address: { city: 'Hyderabad', postcode: '500 033' } })
      }));
      vi.stubGlobal('fetch', fetchStub);
      try {
        const res = await request(app).get('/api/v1/geo/reverse?lat=17.4321&lng=78.4111');
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ success: true, city: 'Hyderabad', pincode: '500033' });
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('GET /api/v1/live/overview exposes counts and recent records without personal data', async () => {
      const res = await request(app).get('/api/v1/live/overview');
      expect(res.status).toBe(200);
      expect(res.body.collections.map((c: any) => c.name)).toContain('requests');
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain(donorPhone);
      expect(serialized).not.toContain(requesterPhone);
    });
  });

  describe('2. Authentication Flow (OTP & JWT)', () => {
    it('POST /api/v1/auth/otp/send initiates OTP for requester', async () => {
      const res = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP)
        .send({ phone: requesterPhone });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(dispatchedOtps.get(requesterPhone)).toMatch(/^\d{6}$/);
    });

    it('POST /api/v1/auth/otp/verify rejects invalid OTP', async () => {
      const actualCode = dispatchedOtps.get(requesterPhone);
      const wrongCode = actualCode === '000000' ? '000001' : '000000';

      const res = await request(app)
        .post('/api/v1/auth/otp/verify')
        .send({ phone: requesterPhone, code: wrongCode });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toMatch(/Invalid/i);
    });

    it('POST /api/v1/auth/otp/verify authenticates requester with dispatched OTP', async () => {
      const code = dispatchedOtps.get(requesterPhone);
      expect(code).toMatch(/^\d{6}$/);

      const res = await request(app)
        .post('/api/v1/auth/otp/verify')
        .send({ phone: requesterPhone, code, name: 'Integration Requester', role: 'requester' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.user).toBeDefined();
      expect(res.body.user.phone).toBe(requesterPhone);

      requesterToken = res.body.accessToken;
      requesterId = res.body.user.id;
    });

    it('POST /api/v1/auth/otp/verify creates and authenticates donor user', async () => {
      const sendRes = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP)
        .send({ phone: donorPhone });
      expect(sendRes.status).toBe(200);

      const donorCode = dispatchedOtps.get(donorPhone);
      expect(donorCode).toMatch(/^\d{6}$/);

      const res = await request(app)
        .post('/api/v1/auth/otp/verify')
        .send({ phone: donorPhone, code: donorCode, name: 'Integration Donor', role: 'donor' });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeDefined();
      donorToken = res.body.accessToken;
    });
  });

  describe('3. Donor Registration & NBTC Demographic Rules', () => {
    it('rejects underage donor (<18 years old) per NBTC guidelines', async () => {
      const underageDob = new Date();
      underageDob.setFullYear(underageDob.getFullYear() - 16); // 16 years old

      const res = await request(app)
        .post('/api/v1/donors')
        .set('Authorization', `Bearer ${donorToken}`)
        .send({
          bloodGroup: 'O+',
          gender: 'male',
          dob: underageDob.toISOString().split('T')[0],
          weightKg: 65,
          location: { type: 'Point', coordinates: [78.411, 17.432] },
          city: 'Hyderabad',
          pincode: '500033',
          consent: { contact: true, whatsapp: true, version: '1.0' }
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/age/i);
    });

    it('rejects underweight donor (<45 kg) per NBTC guidelines', async () => {
      const res = await request(app)
        .post('/api/v1/donors')
        .set('Authorization', `Bearer ${donorToken}`)
        .send({
          bloodGroup: 'O+',
          gender: 'male',
          dob: '1995-04-12',
          weightKg: 42, // Under 45 kg
          location: { type: 'Point', coordinates: [78.411, 17.432] },
          city: 'Hyderabad',
          pincode: '500033',
          consent: { contact: true, whatsapp: true, version: '1.0' }
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/weight/i);
    });

    it('rejects registration without DPDP Act consent', async () => {
      const res = await request(app)
        .post('/api/v1/donors')
        .set('Authorization', `Bearer ${donorToken}`)
        .send({
          bloodGroup: 'O+',
          gender: 'male',
          dob: '1995-04-12',
          weightKg: 68,
          location: { type: 'Point', coordinates: [78.411, 17.432] },
          city: 'Hyderabad',
          pincode: '500033',
          consent: { contact: false, whatsapp: true, version: '1.0' }
        });

      expect(res.status).toBe(400);
    });

    it('successfully registers an eligible donor with valid profile and consent', async () => {
      const res = await request(app)
        .post('/api/v1/donors')
        .set('Authorization', `Bearer ${donorToken}`)
        .send({
          bloodGroup: 'O+',
          gender: 'male',
          dob: '1995-04-12',
          weightKg: 70,
          location: { type: 'Point', coordinates: [78.411, 17.432] },
          city: 'Hyderabad',
          pincode: '500033',
          maxTravelKm: 20,
          consent: { contact: true, whatsapp: true, version: '1.0' }
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.donor).toBeDefined();
      expect(res.body.donor.bloodGroup).toBe('O+');
      expect(res.body.donor.availability).toBe('available');
      donorId = res.body.donor._id;
    });
  });

  describe('4. Emergency Request Creation & Public Tracking', () => {
    it('creates one request when the same submission arrives several times', async () => {
      const submit = (idempotencyKey: string) =>
        request(app)
          .post('/api/v1/requests')
          .set('Authorization', `Bearer ${requesterToken}`)
          .send({
            patient: { age: 30, gender: 'male', bloodGroup: 'AB-' },
            unitsNeeded: 1,
            hospital: {
              name: 'Idempotency Test Hospital',
              address: 'Remote test location',
              // Far from every test donor, so no alerts go out.
              location: { type: 'Point', coordinates: [94.9, 27.4] }
            },
            urgency: 'planned',
            idempotencyKey
          });
      try {
        await RequestModel.init(); // the unique index must exist before the race
        const together = await Promise.all([1, 2, 3].map(() => submit('lifecycle-test-key-1')));
        const again = await submit('lifecycle-test-key-1');
        const statuses = together.map((r) => r.status).sort();
        expect(statuses).toEqual([200, 200, 201]);
        expect(again.status).toBe(200);
        expect(new Set([...together, again].map((r) => r.body.request.code)).size).toBe(1);

        const different = await submit('lifecycle-test-key-2');
        expect(different.status).toBe(201);
        expect(await RequestModel.countDocuments({ requesterId, 'hospital.name': 'Idempotency Test Hospital' })).toBe(2);
      } finally {
        const created = await RequestModel.find({ 'hospital.name': 'Idempotency Test Hospital' }).select('_id');
        created.forEach((r) => cancelRequestTimers(String(r._id)));
        await RequestModel.deleteMany({ _id: { $in: created.map((r) => r._id) } });
        await RateLimitBucket.deleteMany({ key: `req:create:${requesterId}` });
      }
    });

    it('creates an emergency blood request with auto-expanded compatible groups', async () => {
      const res = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${requesterToken}`)
        .send({
          patient: { age: 42, gender: 'female', bloodGroup: 'A+' },
          unitsNeeded: 1,
          hospital: {
            name: 'Apollo Jubilee Hills Emergency Wing',
            address: 'Road No 72, Jubilee Hills, Hyderabad',
            location: { type: 'Point', coordinates: [78.411, 17.432] }
          },
          urgency: 'critical',
          exactMatchOnly: false
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.request.code).toMatch(/^RS-[A-Z0-9]{6}$/);
      // A+ can receive A+, A-, O+, O-
      expect(res.body.request.compatibleGroups).toEqual(expect.arrayContaining(['A+', 'A-', 'O+', 'O-']));
      expect(res.body.request.state).toBe('OPEN');
      expect(res.body.request.unitsConfirmed).toBe(0);

      createdRequestCode = res.body.request.code;
      createdRequestId = res.body.request._id;
    });

    it('GET /api/v1/requests/:code allows unauthenticated tracking with masked PII', async () => {
      const res = await request(app).get(`/api/v1/requests/${createdRequestCode}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.request.code).toBe(createdRequestCode);
      expect(res.body.request.unitsNeeded).toBe(1);
      expect(res.body.request.unitsConfirmed).toBe(0);
      expect(res.body.request.hospital.name).toBe('Apollo Jubilee Hills Emergency Wing');
    });
  });

  describe('5. Concurrency & Donor Acceptance', () => {
    it('rejects an accept with no login and no respond token (401)', async () => {
      const res = await request(app).post(`/api/v1/requests/${createdRequestId}/accept`).send({});
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_REQUIRED');
    });

    it('rejects a logged-in donor who was never notified for this request (403)', async () => {
      // Wave 1 is sent in the background after the request is created. Let it finish first,
      // or it can record this donor's alert right after the line below has removed it.
      await vi.waitFor(
        async () => expect(await AuditEvent.exists({ requestId: createdRequestId, type: 'WAVE_DISPATCHED' })).toBeTruthy(),
        { timeout: 10000 }
      );
      // Matching at creation time may already have alerted this donor; remove that to test the guard.
      await NotificationModel.deleteMany({ requestId: createdRequestId, donorId });
      const res = await request(app)
        .post(`/api/v1/requests/${createdRequestId}/accept`)
        .set('Authorization', `Bearer ${donorToken}`)
        .send({});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('NOT_NOTIFIED');
      const reqDoc = await RequestModel.findById(createdRequestId);
      expect(reqDoc?.unitsConfirmed).toBe(0);
    });

    it('rejects a forged token and a token issued for a different request (403)', async () => {
      const forged = await request(app)
        .post(`/api/v1/requests/${createdRequestId}/accept?t=${'x'.repeat(40)}`)
        .send({});
      expect(forged.status).toBe(403);
      expect(forged.body.code).toBe('INVALID_RESPOND_TOKEN');

      const otherReqToken = signRespondToken({
        requestId: new mongoose.Types.ObjectId().toString(),
        donorId
      });
      const wrongRequest = await request(app)
        .post(`/api/v1/requests/${createdRequestId}/accept?t=${otherReqToken}`)
        .send({});
      expect(wrongRequest.status).toBe(403);
      expect(wrongRequest.body.code).toBe('INVALID_RESPOND_TOKEN');
    });

    it('records donor acceptance and advances request to FULFILLED', async () => {
      await NotificationModel.updateOne(
        { requestId: createdRequestId, donorId: donorId },
        { $setOnInsert: { wave: 1, channel: 'whatsapp', status: 'SENT' } },
        { upsert: true }
      );
      const res = await request(app)
        .post(`/api/v1/requests/${createdRequestId}/accept`)
        .set('Authorization', `Bearer ${donorToken}`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.status).toBe('ACCEPTED');

      // Verify request in DB transitioned to FULFILLED
      const updatedReq = await RequestModel.findById(createdRequestId);
      expect(updatedReq?.unitsConfirmed).toBe(1);
      expect(updatedReq?.state).toBe('FULFILLED');
    });

    it('subsequent acceptance on fulfilled request gets WAITLISTED with no over-allocation', async () => {
      // Create a second donor to compete for the same request
      const secondDonorUser = await User.create({
        phone: '+919988776657',
        name: 'Second Donor Candidate',
        role: 'donor',
        status: 'active'
      });
      const secondDonor = await Donor.create({
        userId: secondDonorUser._id,
        bloodGroup: 'A+',
        gender: 'female',
        dob: new Date('1996-01-01'),
        location: { type: 'Point', coordinates: [78.411, 17.432] },
        city: 'Hyderabad',
        pincode: '500033',
        availability: 'available',
        nextEligibleAt: new Date('2020-01-01'),
        consent: { contact: true, whatsapp: true, version: '1.0' }
      });

      await NotificationModel.updateOne(
        { requestId: createdRequestId, donorId: secondDonor._id },
        { $setOnInsert: { wave: 1, channel: 'whatsapp', status: 'SENT' } },
        { upsert: true }
      );
      const respondToken = signRespondToken({
        requestId: createdRequestId,
        donorId: secondDonor._id.toString()
      });

      // Second donor answers through the signed link from their notification
      const res = await request(app)
        .post(`/api/v1/requests/${createdRequestId}/accept?t=${respondToken}`)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.status).toBe('WAITLISTED');

      // Units confirmed must remain strictly 1
      const reqAfter = await RequestModel.findById(createdRequestId);
      expect(reqAfter?.unitsConfirmed).toBe(1);
    });

    it('requester sees unlocked contact details for accepted donor', async () => {
      const res = await request(app)
        .get(`/api/v1/requests/${createdRequestCode}`)
        .set('Authorization', `Bearer ${requesterToken}`);

      expect(res.status).toBe(200);
      const acceptances = res.body.request.acceptances;
      expect(acceptances.length).toBeGreaterThan(0);

      const acceptedItem = acceptances.find((a: any) => a.status === 'ACCEPTED');
      expect(acceptedItem).toBeDefined();
      expect(acceptedItem.contactUnlocked).toBe(true);
      expect(acceptedItem.phone).toBe(donorPhone);
    });
  });

  describe('6. Request Cancellation & State Machine Enforcement', () => {
    let cancelRequestId: string;
    let cancelRequestCode: string;

    it('creates and then cancels a request', async () => {
      const createRes = await request(app)
        .post('/api/v1/requests')
        .set('Authorization', `Bearer ${requesterToken}`)
        .send({
          patient: { age: 50, gender: 'male', bloodGroup: 'B+' },
          unitsNeeded: 2,
          hospital: {
            name: 'City Care Hospital',
            address: 'Somajiguda, Hyderabad',
            location: { type: 'Point', coordinates: [78.45, 17.42] }
          },
          urgency: 'urgent'
        });

      cancelRequestId = createRes.body.request._id;
      cancelRequestCode = createRes.body.request.code;

      const cancelRes = await request(app)
        .post(`/api/v1/requests/${cancelRequestId}/close`)
        .set('Authorization', `Bearer ${requesterToken}`)
        .send({ state: 'CANCELLED', reason: 'Units arranged from alternative source' });

      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.success).toBe(true);
      expect(cancelRes.body.request.state).toBe('CANCELLED');

      await NotificationModel.updateOne(
        { requestId: cancelRequestId, donorId: donorId },
        { $setOnInsert: { wave: 1, channel: 'whatsapp', status: 'SENT' } },
        { upsert: true }
      );

      // Attempt to accept on cancelled request
      const acceptRes = await request(app)
        .post(`/api/v1/requests/${cancelRequestId}/accept`)
        .set('Authorization', `Bearer ${donorToken}`)
        .send({});

      // A cancelled request refuses new acceptances outright and nothing is counted
      expect(acceptRes.status).toBe(409);
      expect(acceptRes.body.success).toBe(false);
      expect(acceptRes.body.error).toMatch(/no longer active/i);
      const reqDoc = await RequestModel.findById(cancelRequestId);
      expect(reqDoc?.unitsConfirmed).toBe(0);
      expect(reqDoc?.state).toBe('CANCELLED');

      // Cleanup
      await RequestModel.findByIdAndDelete(cancelRequestId);
    });
  });

  describe('7. Members and alerts', () => {
    it('refuses a second donor sign-up with the same number and points to sign in (409)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP)
        .send({ phone: donorPhone, purpose: 'register' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ALREADY_REGISTERED');
      expect(res.body.error).toMatch(/sign in/i);
    });

    it('lists the requests a donor was alerted to, newest first', async () => {
      const res = await request(app).get('/api/v1/donors/me/alerts').set('Authorization', `Bearer ${donorToken}`);
      expect(res.status).toBe(200);
      expect(res.body.isDonor).toBe(true);
      const alert = res.body.alerts.find((a: any) => a.code === createdRequestCode);
      expect(alert).toBeDefined();
      expect(alert.bloodGroup).toBeDefined();
      expect(alert.myResponse).toBe('ACCEPTED');
    });

    it('a requester without a donor profile gets an empty list', async () => {
      const res = await request(app).get('/api/v1/donors/me/alerts').set('Authorization', `Bearer ${requesterToken}`);
      expect(res.status).toBe(200);
      expect(res.body.isDonor).toBe(false);
      expect(res.body.alerts).toEqual([]);
    });

    it('records "not this time" only for requests the donor was alerted to', async () => {
      const ok = await request(app)
        .post(`/api/v1/donors/me/alerts/${createdRequestId}/decline`)
        .set('Authorization', `Bearer ${donorToken}`);
      expect(ok.status).toBe(200);
      const missing = await request(app)
        .post(`/api/v1/donors/me/alerts/${new mongoose.Types.ObjectId().toString()}/decline`)
        .set('Authorization', `Bearer ${donorToken}`);
      expect(missing.status).toBe(404);
      const bad = await request(app)
        .post('/api/v1/donors/me/alerts/not-an-id/decline')
        .set('Authorization', `Bearer ${donorToken}`);
      expect(bad.status).toBe(400);
    });
  });
});
