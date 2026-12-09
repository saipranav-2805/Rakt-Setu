import { Request, Response, Router } from 'express';
import rateLimit, { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import {
  createEmergencyRequest,
  getPublicRequestByCode,
  streamRequestUpdates,
  acceptRequest,
  declineRequest,
  closeRequest,
  reportSuspiciousRequest,
  simulateDonorAcceptance,
  createRequestSchema,
  requestCodeParamSchema,
  requestIdParamSchema,
  streamQuerySchema,
  acceptRequestQuerySchema,
  acceptRequestSchema,
  closeRequestSchema,
  reportRequestSchema,
  simulateAcceptSchema
} from '../controllers/requestController.js';
import { AuthenticatedRequest, requireAuth, optionalAuth } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import {
  RateLimitBucket,
  decrementRateLimitBucket,
  incrementRateLimitBucket
} from '../models/RateLimitBucket.js';

const REQUEST_CREATE_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const REQUEST_CREATE_MAX = 10;

class MongoRequestRateLimitStore implements Store {
  public readonly localKeys = false;
  public readonly prefix: string;
  private windowMs: number;

  constructor(prefix = 'req:create:', windowMs = REQUEST_CREATE_WINDOW_MS) {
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

const requestCreateLimiter = rateLimit({
  windowMs: REQUEST_CREATE_WINDOW_MS,
  limit: REQUEST_CREATE_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  store: new MongoRequestRateLimitStore('req:create:', REQUEST_CREATE_WINDOW_MS),
  keyGenerator: (req: Request) => {
    const authReq = req as AuthenticatedRequest;
    if (authReq.user?._id) {
      return String(authReq.user._id);
    }
    return req.ip || req.socket.remoteAddress || 'unknown';
  },
  handler: (req: Request, res: Response) => {
    const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const retryAfterSeconds = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(REQUEST_CREATE_WINDOW_MS / 1000);

    res.status(429).json({
      success: false,
      error: 'Too many blood requests created. Please try again later.',
      code: 'REQUEST_RATE_LIMITED',
      retryAfterSeconds
    });
  }
});

const router = Router();

router.post(
  '/',
  requireAuth,
  requestCreateLimiter,
  validate(createRequestSchema),
  createEmergencyRequest
);
router.get(
  '/:code',
  validate(requestCodeParamSchema, 'params'),
  optionalAuth,
  getPublicRequestByCode
);
router.get(
  '/:id/stream',
  validate(requestIdParamSchema, 'params'),
  validate(streamQuerySchema, 'query'),
  streamRequestUpdates
);
router.post(
  '/:id/accept',
  validate(requestIdParamSchema, 'params'),
  validate(acceptRequestQuerySchema, 'query'),
  optionalAuth,
  validate(acceptRequestSchema),
  acceptRequest
);
router.post(
  '/:id/decline',
  validate(requestIdParamSchema, 'params'),
  validate(acceptRequestQuerySchema, 'query'),
  optionalAuth,
  declineRequest
);
router.post(
  '/:id/simulate-accept',
  validate(requestIdParamSchema, 'params'),
  requireAuth,
  validate(simulateAcceptSchema),
  simulateDonorAcceptance
);
router.post(
  '/:id/close',
  validate(requestIdParamSchema, 'params'),
  requireAuth,
  validate(closeRequestSchema),
  closeRequest
);
router.post(
  '/:id/report',
  validate(requestIdParamSchema, 'params'),
  optionalAuth,
  validate(reportRequestSchema),
  reportSuspiciousRequest
);

export default router;
