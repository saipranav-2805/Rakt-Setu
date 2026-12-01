import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import {
  OtpServiceError,
  sendOtpChallenge,
  verifyOtpChallenge
} from '../services/otp/otpService.js';
import { normalizePhoneE164 } from '../utils/phone.js';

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
      expiresInSeconds: result.expiresInSeconds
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
        res.status(403).json({ success: false, error: 'User account inactive or banned' });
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

    const accessToken = jwt.sign(
      { userId: user._id, role: user.role },
      env.jwtAccessSecret,
      { expiresIn: env.jwtAccessExpiresIn as jwt.SignOptions['expiresIn'] }
    );

    const refreshToken = jwt.sign(
      { userId: user._id },
      env.jwtRefreshSecret,
      { expiresIn: env.jwtRefreshExpiresIn as jwt.SignOptions['expiresIn'] }
    );

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: env.isProduction,
      sameSite: env.isProduction ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });

    res.status(200).json({
      success: true,
      accessToken,
      user: {
        id: user._id,
        phone: user.phone,
        name: user.name,
        role: user.role,
        status: user.status
      }
    });
  } catch (err) {
    if (err instanceof OtpServiceError) {
      respondOtpError(res, err);
      return;
    }
    next(err);
  }
}
