import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { OtpChallenge, OtpPurpose } from '../../models/OtpChallenge.js';
import {
  decrementRateLimitBucket,
  incrementRateLimitBucket
} from '../../models/RateLimitBucket.js';
import { appendAuditEvent } from '../audit/hashChain.js';
import { getOtpSender, OtpDeliveryError } from '../notifications/index.js';
import { maskEmail } from '../email/EmailSender.js';
import { User } from '../../models/User.js';
import { Donor } from '../../models/Donor.js';
import { hashPhone, maskPhone, normalizePhoneE164 } from '../../utils/phone.js';

export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCKOUT_MINUTES = 15;
export const OTP_LOCKOUT_MS = OTP_LOCKOUT_MINUTES * 60 * 1000;
export const OTP_RESEND_COOLDOWN_SECONDS = 30;
export const OTP_RESEND_COOLDOWN_MS = OTP_RESEND_COOLDOWN_SECONDS * 1000;
export const OTP_PHONE_RATE_LIMIT_MAX = 5;
export const OTP_PHONE_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export type OtpServiceErrorCode =
  | 'INVALID_PHONE'
  | 'OTP_COOLDOWN'
  | 'OTP_RATE_LIMITED'
  | 'OTP_LOCKED'
  | 'OTP_EXPIRED'
  | 'OTP_INVALID'
  | 'SANDBOX_NOT_JOINED'
  | 'SESSION_EXPIRED'
  | 'PROVIDER_UNCONFIGURED'
  | 'EMAIL_REQUIRED'
  | 'EMAIL_IN_USE'
  | 'ALREADY_REGISTERED'
  | 'DELIVERY_FAILED';

export interface OtpServiceErrorOptions {
  retryAfterSeconds?: number;
  attemptsLeft?: number;
}

export class OtpServiceError extends Error {
  public readonly code: OtpServiceErrorCode;
  public readonly statusCode: number;
  public readonly retryAfterSeconds?: number;
  public readonly attemptsLeft?: number;

  constructor(
    code: OtpServiceErrorCode,
    message: string,
    statusCode: number,
    options: OtpServiceErrorOptions = {}
  ) {
    super(message);
    this.name = 'OtpServiceError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.attemptsLeft = options.attemptsLeft;
    Object.setPrototypeOf(this, OtpServiceError.prototype);
  }
}

export interface SendOtpResult {
  phoneE164: string;
  maskedPhone: string;
  maskedEmail?: string;
  cooldownSeconds: number;
  expiresInSeconds: number;
  providerMessageId?: string;
  demoOtp?: string;
}

export interface VerifyOtpResult {
  phoneE164: string;
  maskedPhone: string;
  phoneHash: string;
  purpose: OtpPurpose;
  email?: string;
}

/**
 * Generate a cryptographically random 6-digit zero-padded numeric OTP.
 */
export function generateOtpCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/**
 * Compute an HMAC-SHA256 digest binding phone, purpose, and OTP code.
 */
export function hashOtpCode(
  phoneE164: string,
  purpose: OtpPurpose,
  code: string,
  secret: string = env.otpHmacSecret
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${phoneE164}:${purpose}:${code}`)
    .digest('hex');
}

/**
 * Constant-time comparison of an incoming OTP against a stored HMAC-SHA256 hex digest.
 */
export function verifyOtpHash(
  phoneE164: string,
  purpose: OtpPurpose,
  code: string,
  expectedHash: string,
  secret: string = env.otpHmacSecret
): boolean {
  if (!expectedHash || typeof expectedHash !== 'string') {
    return false;
  }

  const actualHash = hashOtpCode(phoneE164, purpose, code, secret);
  const actualBuf = Buffer.from(actualHash, 'utf8');
  const expectedBuf = Buffer.from(expectedHash, 'utf8');

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function secondsUntil(target: Date, now: Date): number {
  return Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));
}

/**
 * Issue and dispatch a new 6-digit OTP challenge for a phone number.
 * Enforces 15-minute lockout preservation, 30s resend cooldown, and 5 sends/phone/hour.
 */
export async function sendOtpChallenge(
  rawPhone: string,
  purpose: OtpPurpose = 'login',
  emailInput?: string
): Promise<SendOtpResult> {
  const phoneE164 = normalizePhoneE164(rawPhone);
  if (!phoneE164) {
    throw new OtpServiceError('INVALID_PHONE', 'Valid phone number required', 400);
  }

  const now = new Date();
  const maskedPhone = maskPhone(phoneE164);
  const phoneHash = hashPhone(phoneE164, env.otpHmacSecret);
  const existing = await OtpChallenge.findOne({ phone: phoneE164 }).exec();

  // Never reset attempts or lockedUntil when resending while locked
  if (existing?.lockedUntil && existing.lockedUntil.getTime() > now.getTime()) {
    throw new OtpServiceError(
      'OTP_LOCKED',
      'Too many failed verification attempts. Please try again later.',
      429,
      { retryAfterSeconds: secondsUntil(existing.lockedUntil, now) }
    );
  }

  // Enforce 30s resend cooldown
  if (existing && existing.resendAvailableAt.getTime() > now.getTime()) {
    throw new OtpServiceError(
      'OTP_COOLDOWN',
      'Please wait before requesting another verification code.',
      429,
      { retryAfterSeconds: secondsUntil(existing.resendAvailableAt, now) }
    );
  }

  // The email channel needs a destination. An existing account always receives the code at the
  // email on file (so knowing a phone number is not enough to hijack it); a new number must supply one.
  // One person, one account: a number that already belongs to a donor can't sign up again, and
  // an email already on an account can't be reused for a new number. Both point to sign in.
  if (purpose === 'register') {
    const member = await User.findOne({ phone: phoneE164 }).select('_id').lean().exec();
    if (member && (await Donor.exists({ userId: member._id }))) {
      throw new OtpServiceError(
        'ALREADY_REGISTERED',
        'You’re already registered as a donor with this number. Sign in instead.',
        409
      );
    }
  }

  const sender = getOtpSender();
  let deliveryEmail: string | undefined;
  if (sender.name === 'email') {
    const account = await User.findOne({ phone: phoneE164 }).select('email').lean().exec();
    if (account) {
      deliveryEmail = account.email;
      if (!deliveryEmail) {
        throw new OtpServiceError(
          'EMAIL_REQUIRED',
          'This account has no email on file, so a code cannot be sent.',
          403
        );
      }
    } else {
      deliveryEmail = emailInput?.trim().toLowerCase();
      if (!deliveryEmail) {
        throw new OtpServiceError(
          'EMAIL_REQUIRED',
          'Enter an email address to create your account. The code is sent there.',
          400
        );
      }
      const taken = await User.exists({ email: deliveryEmail });
      if (taken) {
        throw new OtpServiceError(
          'EMAIL_IN_USE',
          'This email already belongs to a member. Sign in with the number you registered, or use another email.',
          409
        );
      }
    }
  }

  // Enforce 5 sends/phone/hour via persistent MongoDB TTL RateLimitBucket
  const bucketKey = `otp:phone:${phoneE164}`;
  const bucket = await incrementRateLimitBucket(bucketKey, OTP_PHONE_RATE_LIMIT_WINDOW_MS);
  if (bucket.count > OTP_PHONE_RATE_LIMIT_MAX) {
    throw new OtpServiceError(
      'OTP_RATE_LIMITED',
      'Too many OTP requests for this phone number. Please try again later.',
      429,
      { retryAfterSeconds: secondsUntil(bucket.expiresAt, now) }
    );
  }

  const code = generateOtpCode();
  const codeHash = hashOtpCode(phoneE164, purpose, code);
  const ttlSeconds = env.otpTtlSeconds;
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const resendAvailableAt = new Date(now.getTime() + OTP_RESEND_COOLDOWN_MS);

  let deliveryResult: { providerMessageId?: string };

  try {
    deliveryResult = await sender.send(phoneE164, code, { purpose, email: deliveryEmail });
  } catch (err) {
    // Do not penalize hourly quota or cooldown if provider failed before delivery
    await decrementRateLimitBucket(bucketKey).catch(() => undefined);

    if (err instanceof OtpDeliveryError) {
      throw new OtpServiceError(err.code, err.message, err.statusCode);
    }

    throw new OtpServiceError(
      'DELIVERY_FAILED',
      'Unable to deliver verification code right now. Please try again.',
      502
    );
  }

  // Preserve active attempts on resend; reset only if no active unlocked challenge exists
  const lockExpired = Boolean(existing?.lockedUntil && existing.lockedUntil.getTime() <= now.getTime());
  const challengeExpired = Boolean(!existing || existing.expiresAt.getTime() <= now.getTime());
  const preservedAttempts = lockExpired || challengeExpired ? 0 : existing!.attempts;

  await OtpChallenge.findOneAndUpdate(
    { phone: phoneE164 },
    {
      $set: {
        phone: phoneE164,
        purpose,
        ...(deliveryEmail ? { email: deliveryEmail } : {}),
        codeHash,
        attempts: preservedAttempts,
        lockedUntil: null,
        resendAvailableAt,
        expiresAt
      }
    },
    { upsert: true, new: true }
  ).exec();

  await appendAuditEvent({
    actor: maskedPhone,
    type: 'OTP_SEND',
    payload: {
      phoneHash,
      maskedPhone,
      purpose,
      channel: sender.name,
      providerMessageId: deliveryResult.providerMessageId ?? null
    }
  });

  const exposeDemoOtp =
    (env.demoEnabled || env.otpProvider === 'demo') &&
    (sender.name === 'console' || sender.name === 'demo');

  return {
    phoneE164,
    maskedPhone,
    ...(deliveryEmail ? { maskedEmail: maskEmail(deliveryEmail) } : {}),
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiresInSeconds: ttlSeconds,
    providerMessageId: deliveryResult.providerMessageId,
    ...(exposeDemoOtp ? { demoOtp: code } : {})
  };
}

/**
 * Verify a 6-digit OTP challenge for a phone number and purpose.
 * Enforces single-use deletion, constant-time HMAC comparison, 5-attempt lockout,
 * generic error messages, and masked/hashed audit logging.
 */
export async function verifyOtpChallenge(
  rawPhone: string,
  code: string,
  purpose: OtpPurpose = 'login'
): Promise<VerifyOtpResult> {
  const phoneE164 = normalizePhoneE164(rawPhone);
  if (!phoneE164) {
    throw new OtpServiceError('INVALID_PHONE', 'Valid phone number required', 400);
  }

  const now = new Date();
  const maskedPhone = maskPhone(phoneE164);
  const phoneHash = hashPhone(phoneE164, env.otpHmacSecret);

  const challenge = await OtpChallenge.findOne({ phone: phoneE164 }).exec();
  if (!challenge) {
    throw new OtpServiceError(
      'OTP_INVALID',
      'Invalid or expired verification code. Please request a new OTP.',
      400
    );
  }

  if (challenge.lockedUntil && challenge.lockedUntil.getTime() > now.getTime()) {
    throw new OtpServiceError(
      'OTP_LOCKED',
      'Too many failed verification attempts. Please try again later.',
      429,
      { retryAfterSeconds: secondsUntil(challenge.lockedUntil, now) }
    );
  }

  if (challenge.expiresAt.getTime() <= now.getTime() || !challenge.codeHash) {
    await OtpChallenge.deleteOne({ _id: challenge._id }).exec();
    await appendAuditEvent({
      actor: maskedPhone,
      type: 'OTP_VERIFY_FAILED',
      payload: {
        phoneHash,
        maskedPhone,
        purpose,
        reason: 'expired'
      }
    });
    throw new OtpServiceError(
      'OTP_EXPIRED',
      'Verification code has expired. Please request a new one.',
      400
    );
  }

  const purposeMatches = challenge.purpose === purpose;
  const codeMatches = verifyOtpHash(phoneE164, purpose, code, challenge.codeHash);

  if (!purposeMatches || !codeMatches) {
    const nextAttempts = challenge.attempts + 1;

    if (nextAttempts >= OTP_MAX_ATTEMPTS) {
      const lockedUntil = new Date(now.getTime() + OTP_LOCKOUT_MS);
      challenge.attempts = nextAttempts;
      challenge.codeHash = null;
      challenge.lockedUntil = lockedUntil;
      // Extend document TTL so MongoDB keeps the 15-minute lockout intact
      challenge.expiresAt = lockedUntil;
      await challenge.save();

      await appendAuditEvent({
        actor: maskedPhone,
        type: 'OTP_LOCKOUT',
        payload: {
          phoneHash,
          maskedPhone,
          purpose,
          attempts: nextAttempts,
          lockedUntil: lockedUntil.toISOString()
        }
      });

      throw new OtpServiceError(
        'OTP_LOCKED',
        'Too many failed verification attempts. Temporarily locked for 15 minutes.',
        429,
        {
          retryAfterSeconds: OTP_LOCKOUT_MINUTES * 60,
          attemptsLeft: 0
        }
      );
    }

    challenge.attempts = nextAttempts;
    await challenge.save();

    const attemptsLeft = OTP_MAX_ATTEMPTS - nextAttempts;
    await appendAuditEvent({
      actor: maskedPhone,
      type: 'OTP_VERIFY_FAILED',
      payload: {
        phoneHash,
        maskedPhone,
        purpose,
        attempts: nextAttempts,
        attemptsLeft
      }
    });

    throw new OtpServiceError(
      'OTP_INVALID',
      `Invalid verification code. ${attemptsLeft} attempt${attemptsLeft === 1 ? '' : 's'} remaining.`,
      400,
      { attemptsLeft }
    );
  }

  // Single use: atomically consume challenge on verify success
  const consumed = await OtpChallenge.findOneAndDelete({
    _id: challenge._id,
    codeHash: challenge.codeHash
  }).exec();

  if (!consumed) {
    throw new OtpServiceError(
      'OTP_INVALID',
      'Invalid or expired verification code. Please request a new OTP.',
      400
    );
  }

  await appendAuditEvent({
    actor: maskedPhone,
    type: 'OTP_VERIFY_SUCCESS',
    payload: {
      phoneHash,
      maskedPhone,
      purpose
    }
  });

  return {
    phoneE164,
    maskedPhone,
    phoneHash,
    purpose,
    ...(consumed.email ? { email: consumed.email } : {})
  };
}
