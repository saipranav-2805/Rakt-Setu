import crypto from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { OtpChallenge } from '../../src/models/OtpChallenge.js';
import { RateLimitBucket } from '../../src/models/RateLimitBucket.js';
import { RefreshToken } from '../../src/models/RefreshToken.js';
import { User } from '../../src/models/User.js';
import { OtpSender, setOtpSender } from '../../src/services/notifications/index.js';

function extractCookiePair(setCookieHeader: string[] | string | undefined, name: string): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Missing Set-Cookie for ${name}`);
  }
  return match.split(';')[0];
}

function getSetCookieLine(setCookieHeader: string[] | string | undefined, name: string): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Missing Set-Cookie line for ${name}`);
  }
  return match;
}

describe('API Integration: Cross-Site Auth, Refresh Rotation, Logout & Strict CORS', () => {
  const MONGODB_TEST_URI =
    process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';
  const TEST_IP = '198.51.100.88';

  const cookiePhone = '+919822400001';
  const prodCookiePhone = '+919822400002';
  const refreshPhone = '+919822400003';
  const mePhone = '+919822400004';
  const logoutPhone = '+919822400005';
  const allTestPhones = [cookiePhone, prodCookiePhone, refreshPhone, mePhone, logoutPhone];

  const dispatchedOtps = new Map<string, string>();
  const spySender: OtpSender = {
    name: 'console',
    async send(phoneE164, code) {
      dispatchedOtps.set(phoneE164, code);
      return { providerMessageId: `cross_site_${crypto.randomUUID()}` };
    }
  };

  async function cleanupTestData(): Promise<void> {
    const users = await User.find({ phone: { $in: allTestPhones } }).select('_id');
    const userIds = users.map((u) => u._id);

    await Promise.all([
      RefreshToken.deleteMany({ userId: { $in: userIds } }),
      User.deleteMany({ phone: { $in: allTestPhones } }),
      OtpChallenge.deleteMany({ phone: { $in: allTestPhones } }),
      RateLimitBucket.deleteMany({
        $or: [
          { key: { $in: allTestPhones.map((p) => `otp:phone:${p}`) } },
          { key: `otp:ip:${TEST_IP}` }
        ]
      })
    ]);
  }

  async function issueOtpAndVerify(phone: string, name = 'CrossSite User') {
    const sendRes = await request(app)
      .post('/api/v1/auth/otp/send')
      .set('X-Forwarded-For', TEST_IP)
      .send({ phone, purpose: 'login' });
    expect(sendRes.status).toBe(200);

    const code = dispatchedOtps.get(phone);
    expect(code).toMatch(/^\d{6}$/);

    const verifyRes = await request(app)
      .post('/api/v1/auth/otp/verify')
      .set('X-Forwarded-For', TEST_IP)
      .send({ phone, code, purpose: 'login', name, role: 'requester' });
    expect(verifyRes.status).toBe(200);
    return verifyRes;
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
    await cleanupTestData();
  });

  beforeEach(() => {
    dispatchedOtps.clear();
    setOtpSender(spySender);
  });

  afterEach(() => {
    setOtpSender(null);
  });

  afterAll(async () => {
    setOtpSender(null);
    await cleanupTestData();
    await mongoose.disconnect();
  });

  it('OTP verify returns accessToken and scoped HttpOnly refreshToken cookie (plus Secure; SameSite=None in production)', async () => {
    const devVerify = await issueOtpAndVerify(cookiePhone, 'Dev Cookie User');
    expect(devVerify.body.success).toBe(true);
    expect(devVerify.body.accessToken).toEqual(expect.any(String));

    const devCookieLine = getSetCookieLine(devVerify.headers['set-cookie'], 'refreshToken');
    expect(devCookieLine).toMatch(/^refreshToken=[^;]+/);
    expect(devCookieLine).toMatch(/Path=\/api\/v1\/auth/i);
    expect(devCookieLine).toMatch(/HttpOnly/i);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevSameSite = process.env.COOKIE_SAME_SITE;
    const prevOtpHmac = process.env.OTP_HMAC_SECRET;
    const prevAccessSecret = process.env.JWT_ACCESS_SECRET;
    const prevRefreshSecret = process.env.JWT_REFRESH_SECRET;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.COOKIE_SAME_SITE;
      process.env.OTP_HMAC_SECRET = 'prod-otp-hmac-secret-at-least-32-chars-long';
      process.env.JWT_ACCESS_SECRET = 'prod-jwt-access-secret-at-least-32-chars';
      process.env.JWT_REFRESH_SECRET = 'prod-jwt-refresh-secret-at-least-32-chars';

      const prodVerify = await issueOtpAndVerify(prodCookiePhone, 'Prod Cookie User');
      expect(prodVerify.body.accessToken).toEqual(expect.any(String));

      const prodCookieLine = getSetCookieLine(prodVerify.headers['set-cookie'], 'refreshToken');
      expect(prodCookieLine).toMatch(/^refreshToken=[^;]+/);
      expect(prodCookieLine).toMatch(/Path=\/api\/v1\/auth/i);
      expect(prodCookieLine).toMatch(/HttpOnly/i);
      expect(prodCookieLine).toMatch(/Secure/i);
      expect(prodCookieLine).toMatch(/SameSite=None/i);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSameSite === undefined) delete process.env.COOKIE_SAME_SITE;
      else process.env.COOKIE_SAME_SITE = prevSameSite;
      if (prevOtpHmac === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prevOtpHmac;
      if (prevAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = prevAccessSecret;
      if (prevRefreshSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
      else process.env.JWT_REFRESH_SECRET = prevRefreshSecret;
    }
  });

  it('POST /api/v1/auth/refresh rotates RefreshToken, rejects reuse of old cookie with 401, and revokes token family', async () => {
    const verifyRes = await issueOtpAndVerify(refreshPhone, 'Refresh Rotation User');
    const firstCookie = extractCookiePair(verifyRes.headers['set-cookie'], 'refreshToken');
    const userId = verifyRes.body.user.id;

    const initialTokens = await RefreshToken.find({ userId }).exec();
    expect(initialTokens).toHaveLength(1);
    const familyId = initialTokens[0].familyId;

    // Missing cookie -> 401
    const noCookieRes = await request(app).post('/api/v1/auth/refresh');
    expect(noCookieRes.status).toBe(401);

    // Valid refresh -> rotates token & returns new accessToken + rotated cookie
    const refreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [firstCookie]);

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.success).toBe(true);
    expect(refreshRes.body.accessToken).toEqual(expect.any(String));
    expect(refreshRes.body.user.id).toBe(userId);

    const rotatedCookie = extractCookiePair(refreshRes.headers['set-cookie'], 'refreshToken');
    expect(rotatedCookie).not.toBe(firstCookie);

    const tokensAfterRotation = await RefreshToken.find({ familyId }).sort({ createdAt: 1 }).exec();
    expect(tokensAfterRotation).toHaveLength(2);
    expect(tokensAfterRotation[0].revokedAt).not.toBeNull();
    expect(tokensAfterRotation[1].revokedAt).toBeNull();

    // Reuse of rotated/revoked old refresh cookie -> 401 + revokes entire family
    const reuseRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [firstCookie]);

    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.success).toBe(false);

    const activeFamilyTokens = await RefreshToken.countDocuments({
      familyId,
      revokedAt: null
    }).exec();
    expect(activeFamilyTokens).toBe(0);

    // Even the previously rotated newer cookie is now rejected because the family was revoked
    const postRevokeRes = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [rotatedCookie]);
    expect(postRevokeRes.status).toBe(401);
  });

  it('GET /api/v1/auth/me returns user with Bearer accessToken and 401 without token', async () => {
    const unauthRes = await request(app).get('/api/v1/auth/me');
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.body.success).toBe(false);

    const verifyRes = await issueOtpAndVerify(mePhone, 'Me Endpoint User');
    const accessToken = verifyRes.body.accessToken as string;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual({
      success: true,
      user: {
        id: verifyRes.body.user.id,
        phone: mePhone,
        name: 'Me Endpoint User',
        role: 'requester',
        status: 'active'
      }
    });
  });

  it('POST /api/v1/auth/logout clears cookie and revokes refresh token so subsequent /auth/refresh returns 401', async () => {
    const verifyRes = await issueOtpAndVerify(logoutPhone, 'Logout User');
    const refreshCookie = extractCookiePair(verifyRes.headers['set-cookie'], 'refreshToken');
    const userId = verifyRes.body.user.id;

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', [refreshCookie]);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.success).toBe(true);

    const clearedCookieLine = getSetCookieLine(logoutRes.headers['set-cookie'], 'refreshToken');
    expect(clearedCookieLine).toMatch(/^refreshToken=;/);
    expect(clearedCookieLine).toMatch(/Path=\/api\/v1\/auth/i);

    const activeCount = await RefreshToken.countDocuments({ userId, revokedAt: null }).exec();
    expect(activeCount).toBe(0);

    const refreshAfterLogout = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', [refreshCookie]);
    expect(refreshAfterLogout.status).toBe(401);
  });

  it('enforces strict CORS_ORIGIN allowlist for allowed vs unapproved origins', async () => {
    const prevCorsOrigin = process.env.CORS_ORIGIN;
    const prevClientOrigin = process.env.CLIENT_ORIGIN;
    const prevPreviewRegex = process.env.CORS_ORIGIN_PREVIEW_REGEX;

    try {
      process.env.CORS_ORIGIN = 'https://raktsetu.vercel.app,https://app.raktsetu.in';
      delete process.env.CLIENT_ORIGIN;
      process.env.CORS_ORIGIN_PREVIEW_REGEX = '^https://raktsetu-[a-z0-9-]+\\.vercel\\.app$';

      const allowedRes = await request(app)
        .get('/health')
        .set('Origin', 'https://raktsetu.vercel.app');
      expect(allowedRes.status).toBe(200);
      expect(allowedRes.headers['access-control-allow-origin']).toBe('https://raktsetu.vercel.app');
      expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');

      const previewRes = await request(app)
        .get('/health')
        .set('Origin', 'https://raktsetu-pr42.vercel.app');
      expect(previewRes.status).toBe(200);
      expect(previewRes.headers['access-control-allow-origin']).toBe(
        'https://raktsetu-pr42.vercel.app'
      );
      expect(previewRes.headers['access-control-allow-credentials']).toBe('true');

      const blockedRes = await request(app)
        .get('/health')
        .set('Origin', 'https://evil-attacker.example.com');
      expect(blockedRes.status).toBe(200);
      expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      if (prevCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
      else process.env.CORS_ORIGIN = prevCorsOrigin;
      if (prevClientOrigin === undefined) delete process.env.CLIENT_ORIGIN;
      else process.env.CLIENT_ORIGIN = prevClientOrigin;
      if (prevPreviewRegex === undefined) delete process.env.CORS_ORIGIN_PREVIEW_REGEX;
      else process.env.CORS_ORIGIN_PREVIEW_REGEX = prevPreviewRegex;
    }
  });
});
