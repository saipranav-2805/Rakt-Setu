import crypto from 'crypto';
import { CookieOptions, NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AuthenticatedRequest } from '../middlewares/auth.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { IUser, User } from '../models/User.js';
import {
  OtpServiceError,
  sendOtpChallenge,
  verifyOtpChallenge
} from '../services/otp/otpService.js';
import { normalizePhoneE164 } from '../utils/phone.js';

const REFRESH_COOKIE_NAME = 'refreshToken';
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function getRefreshCookieBaseOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.cookieSameSite,
    path: '/api/v1/auth'
  };
}

export function getRefreshCookieOptions(): CookieOptions {
  return {
    ...getRefreshCookieBaseOptions(),
    maxAge: REFRESH_COOKIE_MAX_AGE_MS
  };
}

function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieBaseOptions());
}

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function serializeUser(user: IUser) {
  return {
    id: user._id,
    phone: user.phone,
    name: user.name,
    role: user.role,
    status: user.status
  };
}

async function issueSessionTokens(
  user: IUser,
  familyId: string = crypto.randomUUID()
): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = jwt.sign(
    { userId: String(user._id), role: user.role },
    env.jwtAccessSecret,
    { expiresIn: env.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'] }
  );

  const refreshToken = jwt.sign(
    { userId: String(user._id), familyId, jti: crypto.randomUUID() },
    env.jwtRefreshSecret,
    { expiresIn: env.jwtRefreshExpiresIn as jwt.SignOptions['expiresIn'] }
  );

  const decodedRefresh = jwt.decode(refreshToken) as { exp?: number } | null;
  const expiresAt = decodedRefresh?.exp
    ? new Date(decodedRefresh.exp * 1000)
    : new Date(Date.now() + REFRESH_COOKIE_MAX_AGE_MS);

  await RefreshToken.create({
    tokenHash: hashRefreshToken(refreshToken),
    userId: user._id,
    familyId,
    revokedAt: null,
    expiresAt
  });

  return { accessToken, refreshToken };
}

const normalizedPhoneSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const normalized = normalizePhoneE164(val);
    if (!normalized) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Valid phone number required (e.g. +919876543210 or 9876543210)'
      });
      return z.NEVER;
    }
    return normalized;
  });

export const sendOtpSchema = z.object({
  phone: normalizedPhoneSchema,
  purpose: z.enum(['login', 'register']).optional().default('login')
});

export const verifyOtpSchema = z.object({
  phone: normalizedPhoneSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '6-digit numeric OTP code required'),
  purpose: z.enum(['login', 'register']).optional().default('login'),
  name: z.string().trim().min(2).max(100).optional(),
  role: z.enum(['requester', 'donor']).optional()
});

function isAdminPhoneAllowlisted(phoneE164: string): boolean {
  return env.adminPhones.some((raw) => {
    const normalized = normalizePhoneE164(raw);
    return normalized === phoneE164 || raw.trim() === phoneE164;
  });
}

function respondOtpError(res: Response, err: OtpServiceError): void {
  res.status(err.statusCode).json({
    success: false,
    error: err.message,
    code: err.code,
    ...(err.retryAfterSeconds !== undefined ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    ...(err.attemptsLeft !== undefined ? { attemptsLeft: err.attemptsLeft } : {})
  });
}

export async function sendOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { phone, purpose } = req.body as z.infer<typeof sendOtpSchema>;

  try {
    const result = await sendOtpChallenge(phone, purpose);
    res.status(200).json({
      success: true,
      message: 'Verification code dispatched successfully',
      maskedPhone: result.maskedPhone,
      cooldownSeconds: result.cooldownSeconds,
      expiresInSeconds: result.expiresInSeconds,
      ...(result.demoOtp ? { demoOtp: result.demoOtp } : {})
    });
  } catch (err) {
    if (err instanceof OtpServiceError) {
      respondOtpError(res, err);
      return;
    }
    next(err);
  }
}

export async function verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
  const { phone, code, purpose, name, role } = req.body as z.infer<typeof verifyOtpSchema>;

  try {
    const verified = await verifyOtpChallenge(phone, code, purpose);
    const allowlistedAdmin = isAdminPhoneAllowlisted(verified.phoneE164);

    let user = await User.findOne({ phone: verified.phoneE164 }).exec();
    if (!user) {
      user = await User.create({
        phone: verified.phoneE164,
        name: name || 'Anonymous User',
        role: allowlistedAdmin ? 'admin' : role || 'requester',
        phoneVerifiedAt: new Date(),
        status: 'active',
        trustScore: 100
      });
    } else {
      if (user.status === 'banned') {
        res.status(403).json({
          success: false,
          error: 'User account inactive or banned',
          code: 'ACCOUNT_BANNED'
        });
        return;
      }
      user.phoneVerifiedAt = new Date();
      if (allowlistedAdmin && user.role !== 'admin') {
        user.role = 'admin';
      }
      if (name && (!user.name || user.name === 'Anonymous User')) {
        user.name = name;
      }
      await user.save();
    }

    const { accessToken, refreshToken } = await issueSessionTokens(user);

    res.cookie(REFRESH_COOKIE_NAME, refreshToken, getRefreshCookieOptions());

    res.status(200).json({
      success: true,
      accessToken,
      user: serializeUser(user)
    });
  } catch (err) {
    if (err instanceof OtpServiceError) {
      respondOtpError(res, err);
      return;
    }
    next(err);
  }
}

export async function refreshAccessToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (!rawToken) {
      res.status(401).json({
        success: false,
        error: 'Refresh token required',
        code: 'REFRESH_TOKEN_REQUIRED'
      });
      return;
    }

    let payload: { userId?: string; familyId?: string; jti?: string };
    try {
      payload = jwt.verify(rawToken, env.jwtRefreshSecret) as {
        userId?: string;
        familyId?: string;
        jti?: string;
      };
    } catch {
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: 'Invalid or expired refresh token',
        code: 'INVALID_REFRESH_TOKEN'
      });
      return;
    }

    if (!payload.userId || !payload.familyId) {
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: 'Invalid refresh token payload',
        code: 'INVALID_REFRESH_TOKEN'
      });
      return;
    }

    const tokenHash = hashRefreshToken(rawToken);
    const storedToken = await RefreshToken.findOne({ tokenHash }).exec();
    const now = new Date();

    if (!storedToken || storedToken.expiresAt.getTime() <= now.getTime()) {
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: 'Invalid or expired refresh token',
        code: 'INVALID_REFRESH_TOKEN'
      });
      return;
    }

    if (storedToken.revokedAt) {
      // Reuse attack detected: revoke the entire token family
      await RefreshToken.updateMany(
        { familyId: storedToken.familyId, revokedAt: null },
        { $set: { revokedAt: now } }
      ).exec();
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: 'Refresh token reuse detected; session revoked',
        code: 'REFRESH_TOKEN_REUSE_DETECTED'
      });
      return;
    }

    const user = await User.findById(storedToken.userId).exec();
    if (!user || user.status === 'banned') {
      await RefreshToken.updateMany(
        { familyId: storedToken.familyId, revokedAt: null },
        { $set: { revokedAt: now } }
      ).exec();
      clearRefreshCookie(res);
      res.status(user?.status === 'banned' ? 403 : 401).json({
        success: false,
        error: 'User account inactive or banned',
        code: user?.status === 'banned' ? 'ACCOUNT_BANNED' : 'INVALID_REFRESH_TOKEN'
      });
      return;
    }

    const revokedCurrent = await RefreshToken.findOneAndUpdate(
      { _id: storedToken._id, revokedAt: null, expiresAt: { $gt: now } },
      { $set: { revokedAt: now } },
      { new: true }
    ).exec();

    if (!revokedCurrent) {
      // Concurrent rotation race or already revoked: revoke the entire family
      await RefreshToken.updateMany(
        { familyId: storedToken.familyId, revokedAt: null },
        { $set: { revokedAt: now } }
      ).exec();
      clearRefreshCookie(res);
      res.status(401).json({
        success: false,
        error: 'Refresh token reuse detected; session revoked',
        code: 'REFRESH_TOKEN_REUSE_DETECTED'
      });
      return;
    }

    const { accessToken, refreshToken: newRefreshToken } = await issueSessionTokens(
      user,
      storedToken.familyId
    );

    res.cookie(REFRESH_COOKIE_NAME, newRefreshToken, getRefreshCookieOptions());

    res.status(200).json({
      success: true,
      accessToken,
      user: serializeUser(user)
    });
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    if (rawToken) {
      await RefreshToken.updateOne(
        { tokenHash: hashRefreshToken(rawToken), revokedAt: null },
        { $set: { revokedAt: new Date() } }
      ).exec();
    }

    clearRefreshCookie(res);
    res.status(200).json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function getCurrentUser(req: Request, res: Response): Promise<void> {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.user) {
    res.status(401).json({
      success: false,
      error: 'Authentication required',
      code: 'AUTH_REQUIRED'
    });
    return;
  }

  res.status(200).json({
    success: true,
    user: serializeUser(authReq.user)
  });
}
