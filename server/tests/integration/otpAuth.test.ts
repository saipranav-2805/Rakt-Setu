import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { OtpChallenge } from '../../src/models/OtpChallenge.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { User } from '../../src/models/User.js';
import { OtpDeliveryError, OtpSender, setOtpSender } from '../../src/services/notifications/index.js';

describe('API Integration: Real OTP Auth & Public Config', () => {
  const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';
  const TEST_IP_GENERAL = '198.51.100.10';
  const TEST_IP_RATELIMIT = '198.51.100.77';

  const primaryPhone = '+919822100001';
  const replayPhone = '+919822100002';
  const legacyDemoPhone = '+919822100003';
  const purposePhone = '+919822100004';
  const existingSandboxPhone = '+919822100005';
  const unknownSandboxPhone = '+919822100006';
  const rateLimitPhones = Array.from({ length: 21 }, (_, idx) => `+9198222000${String(idx + 1).padStart(2, '0')}`);

  const allTestPhones = [
    primaryPhone,
    replayPhone,
    legacyDemoPhone,
    purposePhone,
    existingSandboxPhone,
    unknownSandboxPhone,
    ...rateLimitPhones
  ];

  const dispatchedOtps = new Map<string, { code: string; purpose: string }>();

  const spySender: OtpSender = {
    name: 'console',
    async send(phoneE164, code, ctx) {
      dispatchedOtps.set(phoneE164, { code, purpose: ctx.purpose });
      return { providerMessageId: `spy_${crypto.randomUUID()}` };
    }
  };

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await cleanupTestData();
  });

  afterAll(async () => {
    setOtpSender(null);
    await cleanupTestData();
    await mongoose.disconnect();
  });

  beforeEach(() => {
    dispatchedOtps.clear();
    setOtpSender(spySender);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setOtpSender(null);
  });

  async function cleanupTestData(): Promise<void> {
    await Promise.all([
      User.deleteMany({ phone: { $in: allTestPhones } }),
      OtpChallenge.deleteMany({ phone: { $in: allTestPhones } }),
      RateLimitBucket.deleteMany({
        $or: [
          { key: { $in: allTestPhones.map((p) => `otp:phone:${p}`) } },
          { key: `otp:ip:${TEST_IP_GENERAL}` },
          { key: `otp:ip:${TEST_IP_RATELIMIT}` }
        ]
      })
    ]);
  }

  describe('GET /api/v1/config/public', () => {
    it('returns { otpChannel, sandboxJoinHint, demoEnabled } with zero secrets', async () => {
      const res = await request(app).get('/api/v1/config/public');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body).toHaveProperty('otpChannel');
      expect(res.body).toHaveProperty('sandboxJoinHint');
      expect(typeof res.body.demoEnabled).toBe('boolean');

      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toMatch(/SECRET|TOKEN|AUTH_TOKEN|HMAC|PASSWORD|ACCOUNT_SID/i);
    });

    it('exposes demo/console otpChannel with null sandboxJoinHint without leaking secrets', async () => {
      const prevProvider = process.env.OTP_PROVIDER;
      const prevHmac = process.env.OTP_HMAC_SECRET;

      try {
        process.env.OTP_PROVIDER = 'demo';
        process.env.OTP_HMAC_SECRET = 'super_secret_hmac_key_at_least_32_characters';
        setOtpSender(null);

        const res = await request(app).get('/api/v1/config/public');
        expect(res.status).toBe(200);
        expect(res.body.otpChannel).toBe('demo');
        expect(res.body.sandboxJoinHint).toBeNull();

        const serialized = JSON.stringify(res.body);
        expect(serialized).not.toContain('super_secret_hmac_key_at_least_32_characters');
      } finally {
        if (prevProvider === undefined) delete process.env.OTP_PROVIDER;
        else process.env.OTP_PROVIDER = prevProvider;
        if (prevHmac === undefined) delete process.env.OTP_HMAC_SECRET;
        else process.env.OTP_HMAC_SECRET = prevHmac;
      }
    });
  });

  describe('Full OTP Send -> Verify -> JWT Flow & Security Guards', () => {
    it('completes send -> verify -> JWT flow and sets accessToken + httpOnly refreshToken cookie', async () => {
      const sendRes = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: '9822100001', purpose: 'login' });

      expect(sendRes.status).toBe(200);
      expect(sendRes.body.success).toBe(true);
      expect(sendRes.body.maskedPhone).toBe('+91•••••0001');
      expect(sendRes.body.cooldownSeconds).toBe(30);
      expect(sendRes.body.expiresInSeconds).toBe(300);

      const sent = dispatchedOtps.get(primaryPhone);
      expect(sent).toBeDefined();
      expect(sent!.code).toMatch(/^\d{6}$/);
      expect(sent!.purpose).toBe('login');

      // Response must never expose plaintext OTP code
      expect(sendRes.body.code).toBeUndefined();
      expect(sendRes.body.demoOtp).toBeUndefined();
      expect(JSON.stringify(sendRes.body)).not.toContain(sent!.code);

      const verifyRes = await request(app)
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({
          phone: '09822100001',
          code: sent!.code,
          purpose: 'login',
          name: 'OTP Test User',
          role: 'requester'
        });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.success).toBe(true);
      expect(verifyRes.body.accessToken).toEqual(expect.any(String));
      expect(verifyRes.body.user).toMatchObject({
        phone: primaryPhone,
        name: 'OTP Test User',
        role: 'requester',
        status: 'active'
      });

      const decoded = jwt.verify(verifyRes.body.accessToken, env.jwtAccessSecret) as {
        userId: string;
        role: string;
      };
      expect(decoded.userId).toBe(String(verifyRes.body.user.id));
      expect(decoded.role).toBe('requester');

      const setCookies = verifyRes.headers['set-cookie'];
      expect(Array.isArray(setCookies)).toBe(true);
      const refreshCookie = (setCookies as unknown as string[]).find((c) => c.startsWith('refreshToken='));
      expect(refreshCookie).toBeDefined();
      expect(refreshCookie).toMatch(/HttpOnly/i);
    });

    it('rejects replay of an already-used OTP (400)', async () => {
      await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: replayPhone, purpose: 'login' });

      const code = dispatchedOtps.get(replayPhone)!.code;

      const firstVerify = await request(app)
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: replayPhone, code, purpose: 'login' });
      expect(firstVerify.status).toBe(200);

      const replayVerify = await request(app)
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: replayPhone, code, purpose: 'login' });
      expect(replayVerify.status).toBe(400);
      expect(replayVerify.body.success).toBe(false);
      expect(replayVerify.body.code).toBe('OTP_INVALID');
    });

    it('rejects old demo OTP 123456', async () => {
      // Deterministic non-123456 randomInt for this test so it never flakes on 1-in-1,000,000
      vi.spyOn(crypto, 'randomInt').mockImplementationOnce((() => 739104) as unknown as typeof crypto.randomInt);

      const sendRes = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: legacyDemoPhone, purpose: 'login' });
      expect(sendRes.status).toBe(200);
      expect(dispatchedOtps.get(legacyDemoPhone)?.code).toBe('739104');
      expect(sendRes.body.demoOtp).toBeUndefined();

      const verifyRes = await request(app)
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: legacyDemoPhone, code: '123456', purpose: 'login' });

      expect(verifyRes.status).toBe(400);
      expect(verifyRes.body.success).toBe(false);
      expect(verifyRes.body.code).toBe('OTP_INVALID');
      expect(verifyRes.body.attemptsLeft).toBe(4);
    });

    it('rejects cross-purpose OTP (login code used for register)', async () => {
      await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: purposePhone, purpose: 'login' });

      const code = dispatchedOtps.get(purposePhone)!.code;

      const crossRes = await request(app)
        .post('/api/v1/auth/otp/verify')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: purposePhone, code, purpose: 'register' });

      expect(crossRes.status).toBe(400);
      expect(crossRes.body.success).toBe(false);
      expect(crossRes.body.code).toBe('OTP_INVALID');
    });
  });

  describe('IP Rate Limit & Provider Sandbox Errors', () => {
    it('enforces max 20 sends per IP per hour', async () => {
      for (let i = 0; i < 20; i++) {
        const res = await request(app)
          .post('/api/v1/auth/otp/send')
          .set('X-Forwarded-For', TEST_IP_RATELIMIT)
          .send({ phone: rateLimitPhones[i], purpose: 'login' });
        expect(res.status).toBe(200);
      }

      const blocked = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_RATELIMIT)
        .send({ phone: rateLimitPhones[20], purpose: 'login' });

      expect(blocked.status).toBe(429);
      expect(blocked.body.success).toBe(false);
      expect(blocked.body.code).toBe('OTP_RATE_LIMITED');
      expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
    });

    it('surfaces provider OtpDeliveryError cleanly without leaking user existence', async () => {
      await User.create({
        phone: existingSandboxPhone,
        name: 'Existing User',
        role: 'requester',
        status: 'active'
      });

      const failingSender: OtpSender = {
        name: 'console',
        async send() {
          throw new OtpDeliveryError(
            'DELIVERY_FAILED',
            'OTP delivery service temporarily unavailable',
            502
          );
        }
      };
      setOtpSender(failingSender);

      const existingRes = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: existingSandboxPhone, purpose: 'login' });

      const unknownRes = await request(app)
        .post('/api/v1/auth/otp/send')
        .set('X-Forwarded-For', TEST_IP_GENERAL)
        .send({ phone: unknownSandboxPhone, purpose: 'login' });

      expect(existingRes.status).toBe(502);
      expect(unknownRes.status).toBe(502);
      expect(existingRes.body).toEqual({
        success: false,
        error: 'OTP delivery service temporarily unavailable',
        code: 'DELIVERY_FAILED'
      });
      expect(unknownRes.body).toEqual(existingRes.body);
    });

    it('exposes demoOtp on /auth/otp/send when DEMO_ENABLED=true and console/demo sender is active', async () => {
      const prevDemo = process.env.DEMO_ENABLED;
      const demoPhone = '+919822100009';
      try {
        process.env.DEMO_ENABLED = 'true';
        const res = await request(app)
          .post('/api/v1/auth/otp/send')
          .set('X-Forwarded-For', TEST_IP_GENERAL)
          .send({ phone: demoPhone, purpose: 'login' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.demoOtp).toMatch(/^\d{6}$/);
        expect(res.body.demoOtp).toBe(dispatchedOtps.get(demoPhone)?.code);
      } finally {
        await Promise.all([
          OtpChallenge.deleteMany({ phone: demoPhone }),
          RateLimitBucket.deleteMany({ key: `otp:phone:${demoPhone}` })
        ]);
        if (prevDemo === undefined) delete process.env.DEMO_ENABLED;
        else process.env.DEMO_ENABLED = prevDemo;
      }
    });
  });
});
