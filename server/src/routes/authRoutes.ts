import { Router, Request, Response } from 'express';
import rateLimit, { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import {
  getCurrentUser,
  logout,
  refreshAccessToken,
  sendOtp,
  sendOtpSchema,
  verifyOtp,
  verifyOtpSchema
} from '../controllers/authController.js';
import { requireAuth } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import {
  RateLimitBucket,
  decrementRateLimitBucket,
  incrementRateLimitBucket
} from '../models/RateLimitBucket.js';

const IP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const IP_RATE_LIMIT_MAX = 20;

/**
 * Persistent MongoDB TTL-backed Store for express-rate-limit (replaces Redis in In-Process mode).
 */
class MongoRateLimitStore implements Store {
  public readonly localKeys = false;
  public readonly prefix: string;
  private windowMs: number;

  constructor(prefix = 'otp:ip:', windowMs = IP_RATE_LIMIT_WINDOW_MS) {
    this.prefix = prefix;
    this.windowMs = windowMs;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  private bucketKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const now = new Date();
    const doc = await RateLimitBucket.findOne({ key: this.bucketKey(key) }).exec();
    if (!doc || doc.expiresAt.getTime() <= now.getTime()) {
      return undefined;
    }
    return {
      totalHits: doc.count,
      resetTime: doc.expiresAt
    };
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    const result = await incrementRateLimitBucket(this.bucketKey(key), this.windowMs);
    return {
      totalHits: result.count,
      resetTime: result.expiresAt
    };
  }

  async decrement(key: string): Promise<void> {
    await decrementRateLimitBucket(this.bucketKey(key));
  }

  async resetKey(key: string): Promise<void> {
    await RateLimitBucket.deleteOne({ key: this.bucketKey(key) }).exec();
  }
}

const otpSendIpLimiter = rateLimit({
  windowMs: IP_RATE_LIMIT_WINDOW_MS,
  limit: IP_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  store: new MongoRateLimitStore('otp:ip:', IP_RATE_LIMIT_WINDOW_MS),
  keyGenerator: (req: Request) => req.ip || req.socket.remoteAddress || 'unknown',
  handler: (req: Request, res: Response) => {
    const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const retryAfterSeconds = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(IP_RATE_LIMIT_WINDOW_MS / 1000);

    res.status(429).json({
      success: false,
      error: 'Too many OTP requests from this IP address. Please try again later.',
      code: 'OTP_RATE_LIMITED',
      retryAfterSeconds
    });
  }
});

const router = Router();

router.post('/otp/send', otpSendIpLimiter, validate(sendOtpSchema), sendOtp);
router.post('/otp/verify', validate(verifyOtpSchema), verifyOtp);
router.post('/refresh', refreshAccessToken);
router.post('/logout', logout);
router.get('/me', requireAuth, getCurrentUser);

export default router;
