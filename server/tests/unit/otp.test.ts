import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env, OTP_TTL_SECONDS, validateEnv } from '../../src/config/env.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { OtpChallenge } from '../../src/models/OtpChallenge.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { ConsoleOtpProvider } from '../../src/services/notifications/console.provider.js';
import { OtpDeliveryError, OtpSender, setOtpSender } from '../../src/services/notifications/index.js';
import {
  generateOtpCode,
  hashOtpCode,
  OTP_LOCKOUT_MINUTES,
  OTP_MAX_ATTEMPTS,
  OTP_PHONE_RATE_LIMIT_MAX,
  OTP_RESEND_COOLDOWN_SECONDS,
  OtpServiceError,
  sendOtpChallenge,
  verifyOtpChallenge,
  verifyOtpHash
} from '../../src/services/otp/otpService.js';
import { hashPhone, maskPhone, normalizePhoneE164 } from '../../src/utils/phone.js';

describe('Unit: Phone Normalization, Masking & Hashing', () => {
  it('normalizes valid IN and non-IN phone numbers with libphonenumber-js (default IN)', () => {
    expect(normalizePhoneE164('9876543210')).toBe('+919876543210');
    expect(normalizePhoneE164('09876543210')).toBe('+919876543210');
    expect(normalizePhoneE164('+919876543210')).toBe('+919876543210');
    expect(normalizePhoneE164('  +91 98765 43210  ')).toBe('+919876543210');
    expect(normalizePhoneE164('+14155552671')).toBe('+14155552671');
  });

  it('rejects invalid phone numbers', () => {
    expect(normalizePhoneE164('')).toBeNull();
    expect(normalizePhoneE164('   ')).toBeNull();
    expect(normalizePhoneE164('12345')).toBeNull();
    expect(normalizePhoneE164('0000000000')).toBeNull();
    expect(normalizePhoneE164('not-a-phone')).toBeNull();
    expect(normalizePhoneE164('+9112345')).toBeNull();
    expect(normalizePhoneE164('+19999999999')).toBeNull();
  });

  it('masks E.164 phones as +91•••••1234', () => {
    expect(maskPhone('+919876541234')).toBe('+91•••••1234');
    expect(maskPhone('+14155552671')).toBe('+14•••••2671');
    expect(maskPhone('1234')).toBe('•••••');
    expect(maskPhone('')).toBe('•••••');
  });

  it('hashes E.164 phones deterministically with HMAC-SHA256', () => {
    const h1 = hashPhone('+919876543210', 'test-hmac-secret-at-least-32-chars!!');
    const h2 = hashPhone('+919876543210', 'test-hmac-secret-at-least-32-chars!!');
    const h3 = hashPhone('+919876543211', 'test-hmac-secret-at-least-32-chars!!');

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('Unit: Cryptographic OTP Generation & HMAC Verification', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses crypto.randomInt(0, 1_000_000) and zero-pads 6-digit codes', () => {
    const spy = vi
      .spyOn(crypto, 'randomInt')
      .mockImplementationOnce((() => 4219) as unknown as typeof crypto.randomInt)
      .mockImplementationOnce((() => 0) as unknown as typeof crypto.randomInt)
      .mockImplementationOnce((() => 999999) as unknown as typeof crypto.randomInt);

    expect(generateOtpCode()).toBe('004219');
    expect(generateOtpCode()).toBe('000000');
    expect(generateOtpCode()).toBe('999999');

    expect(spy).toHaveBeenCalledTimes(3);
    expect(spy).toHaveBeenNthCalledWith(1, 0, 1_000_000);
  });

  it('generates distinct 6-digit codes and never a fixed 123456', () => {
    const samples = Array.from({ length: 50 }, () => generateOtpCode());
    for (const code of samples) {
      expect(code).toMatch(/^\d{6}$/);
    }
    const unique = new Set(samples);
    expect(unique.size).toBeGreaterThan(25);
    expect(samples.every((c) => c === '123456')).toBe(false);
  });

  it('computes HMAC-SHA256 bound to phone + purpose + code and verifies via crypto.timingSafeEqual', () => {
    const secret = 'unit-test-otp-hmac-secret-32-chars-long';
    const phone = '+919876543210';
    const code = '004219';

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${phone}:login:${code}`)
      .digest('hex');

    const actual = hashOtpCode(phone, 'login', code, secret);
    expect(actual).toBe(expected);
    expect(actual).toMatch(/^[0-9a-f]{64}$/);

    const timingSpy = vi.spyOn(crypto, 'timingSafeEqual');
    expect(verifyOtpHash(phone, 'login', code, actual, secret)).toBe(true);
    expect(timingSpy).toHaveBeenCalledTimes(1);

    // Mismatched code, phone, purpose, secret, or malformed digest all fail
    expect(verifyOtpHash(phone, 'login', '004218', actual, secret)).toBe(false);
    expect(verifyOtpHash('+919876543211', 'login', code, actual, secret)).toBe(false);
    expect(verifyOtpHash(phone, 'register', code, actual, secret)).toBe(false);
    expect(verifyOtpHash(phone, 'login', code, actual, 'other-secret-32-chars-minimum-length')).toBe(false);
    expect(verifyOtpHash(phone, 'login', code, 'short', secret)).toBe(false);
  });

  it('defaults OTP_TTL_SECONDS to 300 and blocks ConsoleOtpProvider / weak env in production', () => {
    expect(OTP_TTL_SECONDS).toBe(300);
    expect(env.otpTtlSeconds).toBe(300);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevProvider = process.env.OTP_PROVIDER;
    try {
      process.env.NODE_ENV = 'production';
      process.env.OTP_PROVIDER = 'console';
      expect(() => new ConsoleOtpProvider()).toThrow(OtpDeliveryError);
      expect(() => validateEnv()).toThrow(/console/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevProvider === undefined) {
        delete process.env.OTP_PROVIDER;
      } else {
        process.env.OTP_PROVIDER = prevProvider;
      }
    }
  });
});

describe('Unit: OTP Service Security Rules (TTL, Attempts, Lockout, Cooldown, Rate Limit & Audit)', () => {
  const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';
  const testPhone = '+919876501234';
  const altPhone = '+919876501235';
  const dispatched: Array<{ phoneE164: string; code: string; purpose: string }> = [];

  const mockSender: OtpSender = {
    name: 'console',
    async send(phoneE164, code, ctx) {
      dispatched.push({ phoneE164, code, purpose: ctx.purpose });
      return { providerMessageId: `mock_${crypto.randomUUID()}` };
    }
  };

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
  });

  afterAll(async () => {
    setOtpSender(null);
    await Promise.all([
      OtpChallenge.deleteMany({ phone: { $in: [testPhone, altPhone] } }),
      RateLimitBucket.deleteMany({ key: { $in: [`otp:phone:${testPhone}`, `otp:phone:${altPhone}`] } })
    ]);
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    dispatched.length = 0;
    setOtpSender(mockSender);
    await Promise.all([
      OtpChallenge.deleteMany({ phone: { $in: [testPhone, altPhone] } }),
      RateLimitBucket.deleteMany({ key: { $in: [`otp:phone:${testPhone}`, `otp:phone:${altPhone}`] } })
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setOtpSender(null);
  });

  it('rejects expired OTP after 5-minute TTL (OTP_TTL_SECONDS=300)', async () => {
    const beforeMs = Date.now();
    const sendRes = await sendOtpChallenge('9876501234', 'login');
    expect(sendRes.expiresInSeconds).toBe(300);
    expect(sendRes.maskedPhone).toBe('+91•••••1234');

    const stored = await OtpChallenge.findOne({ phone: testPhone }).exec();
    expect(stored).not.toBeNull();
    expect(stored!.codeHash).not.toBe(dispatched[0].code);

    const ttlMs = stored!.expiresAt.getTime() - beforeMs;
    expect(ttlMs).toBeGreaterThanOrEqual(299 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(305 * 1000);

    // Expire challenge past 5-minute TTL
    await OtpChallenge.updateOne(
      { phone: testPhone },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    ).exec();

    await expect(verifyOtpChallenge(testPhone, dispatched[0].code, 'login')).rejects.toMatchObject({
      name: 'OtpServiceError',
      code: 'OTP_EXPIRED',
      statusCode: 400
    });

    // Expired challenge must be cleaned up
    const afterExpiry = await OtpChallenge.findOne({ phone: testPhone }).exec();
    expect(afterExpiry).toBeNull();
  });

  it('enforces max 5 verify attempts returning attemptsLeft (4,3,2,1) then invalidates OTP & locks for 15 minutes (429)', async () => {
    const beforeMs = Date.now();
    await sendOtpChallenge(testPhone, 'login');
    const realCode = dispatched[0].code;
    const wrongCode = realCode === '999999' ? '999998' : '999999';

    for (const expectedLeft of [4, 3, 2, 1]) {
      try {
        await verifyOtpChallenge(testPhone, wrongCode, 'login');
        expect.unreachable('Expected OtpServiceError for invalid code');
      } catch (err) {
        expect(err).toBeInstanceOf(OtpServiceError);
        const otpErr = err as OtpServiceError;
        expect(otpErr.code).toBe('OTP_INVALID');
        expect(otpErr.statusCode).toBe(400);
        expect(otpErr.attemptsLeft).toBe(expectedLeft);
      }
    }

    // 5th invalid attempt invalidates OTP and locks phone for 15 minutes
    try {
      await verifyOtpChallenge(testPhone, wrongCode, 'login');
      expect.unreachable('Expected 5th failed attempt to lock phone');
    } catch (err) {
      expect(err).toBeInstanceOf(OtpServiceError);
      const lockErr = err as OtpServiceError;
      expect(lockErr.code).toBe('OTP_LOCKED');
      expect(lockErr.statusCode).toBe(429);
      expect(lockErr.attemptsLeft).toBe(0);
      expect(lockErr.retryAfterSeconds).toBe(OTP_LOCKOUT_MINUTES * 60);
    }

    const lockedChallenge = await OtpChallenge.findOne({ phone: testPhone }).exec();
    expect(lockedChallenge).not.toBeNull();
    expect(lockedChallenge!.codeHash).toBeNull();
    expect(lockedChallenge!.attempts).toBe(OTP_MAX_ATTEMPTS);
    expect(lockedChallenge!.lockedUntil).not.toBeNull();

    const lockDurationMs = lockedChallenge!.lockedUntil!.getTime() - beforeMs;
    expect(lockDurationMs).toBeGreaterThanOrEqual(14 * 60 * 1000);
    expect(lockDurationMs).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);

    // Even the formerly valid OTP must be rejected while locked
    await expect(verifyOtpChallenge(testPhone, realCode, 'login')).rejects.toMatchObject({
      code: 'OTP_LOCKED',
      statusCode: 429
    });
  });

  it('enforces 30s resend cooldown, max 5 sends/phone/hour, and does NOT reset lock or attempts on resend', async () => {
    // 1st send
    const first = await sendOtpChallenge(testPhone, 'login');
    expect(first.cooldownSeconds).toBe(OTP_RESEND_COOLDOWN_SECONDS);

    // Immediate resend within 30s blocked
    await expect(sendOtpChallenge(testPhone, 'login')).rejects.toMatchObject({
      code: 'OTP_COOLDOWN',
      statusCode: 429
    });

    // 2 failed attempts before resend
    const wrongCode = dispatched[0].code === '111111' ? '111112' : '111111';
    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      code: 'OTP_INVALID',
      attemptsLeft: 4
    });
    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      code: 'OTP_INVALID',
      attemptsLeft: 3
    });

    // Simulate 30s cooldown elapsed and resend -> attempts must NOT reset
    await OtpChallenge.updateOne(
      { phone: testPhone },
      { $set: { resendAvailableAt: new Date(Date.now() - 1000) } }
    ).exec();
    await sendOtpChallenge(testPhone, 'login');

    const afterResend = await OtpChallenge.findOne({ phone: testPhone }).exec();
    expect(afterResend!.attempts).toBe(2);

    // Next 3 failed attempts (3, 4, 5) trigger 15-minute lock
    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      attemptsLeft: 2
    });
    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      attemptsLeft: 1
    });
    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      code: 'OTP_LOCKED',
      statusCode: 429
    });

    // Resend after cooldown while locked must still fail with OTP_LOCKED and NOT clear lock
    await OtpChallenge.updateOne(
      { phone: testPhone },
      { $set: { resendAvailableAt: new Date(Date.now() - 1000) } }
    ).exec();
    await expect(sendOtpChallenge(testPhone, 'login')).rejects.toMatchObject({
      code: 'OTP_LOCKED',
      statusCode: 429
    });
    const stillLocked = await OtpChallenge.findOne({ phone: testPhone }).exec();
    expect(stillLocked!.lockedUntil).not.toBeNull();
    expect(stillLocked!.attempts).toBe(5);

    // Test max 5 sends/phone/hour on a fresh phone
    for (let i = 0; i < OTP_PHONE_RATE_LIMIT_MAX; i++) {
      if (i > 0) {
        await OtpChallenge.updateOne(
          { phone: altPhone },
          { $set: { resendAvailableAt: new Date(Date.now() - 1000) } }
        ).exec();
      }
      await sendOtpChallenge(altPhone, 'register');
    }

    await OtpChallenge.updateOne(
      { phone: altPhone },
      { $set: { resendAvailableAt: new Date(Date.now() - 1000) } }
    ).exec();
    await expect(sendOtpChallenge(altPhone, 'register')).rejects.toMatchObject({
      code: 'OTP_RATE_LIMITED',
      statusCode: 429
    });
  });

  it('writes AuditEvent logs with phoneHash and maskedPhone (+91•••••1234) only, never plaintext code or full phone', async () => {
    const startTime = new Date(Date.now() - 10);
    await sendOtpChallenge(testPhone, 'login');
    const code = dispatched[0].code;
    const wrongCode = code === '222222' ? '222223' : '222222';

    await expect(verifyOtpChallenge(testPhone, wrongCode, 'login')).rejects.toMatchObject({
      code: 'OTP_INVALID'
    });
    const verified = await verifyOtpChallenge(testPhone, code, 'login');
    expect(verified.phoneE164).toBe(testPhone);

    const expectedHash = hashPhone(testPhone, env.otpHmacSecret);
    const expectedMask = maskPhone(testPhone);
    expect(expectedMask).toBe('+91•••••1234');

    const events = await AuditEvent.find({
      createdAt: { $gte: startTime },
      'payload.phoneHash': expectedHash
    })
      .sort({ createdAt: 1, _id: 1 })
      .exec();

    const types = events.map((e) => e.type);
    expect(types).toEqual(['OTP_SEND', 'OTP_VERIFY_FAILED', 'OTP_VERIFY_SUCCESS']);

    for (const event of events) {
      expect(event.actor).toBe(expectedMask);
      expect(event.payload.maskedPhone).toBe(expectedMask);
      expect(event.payload.phoneHash).toBe(expectedHash);

      const serialized = JSON.stringify(event.toObject());
      expect(serialized).not.toContain(testPhone);
      expect(serialized).not.toContain('9876501234');
      expect(serialized).not.toContain(code);
    }
  });
});
