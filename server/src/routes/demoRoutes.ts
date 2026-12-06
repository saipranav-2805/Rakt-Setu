import { Router, Request, Response } from 'express';
import rateLimit, { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { z } from 'zod';
import {
  createSession,
  getScenarioState,
  startScenario,
  verifyScenarioAudit
} from '../controllers/demoController.js';
import { requireAuth } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';
import {
  RateLimitBucket,
  decrementRateLimitBucket,
  incrementRateLimitBucket
} from '../models/RateLimitBucket.js';

const DEMO_IP_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const DEMO_IP_RATE_LIMIT_MAX = 10;

class MongoDemoRateLimitStore implements Store {
  public readonly localKeys = false;
  public readonly prefix: string;
  private windowMs: number;

  constructor(prefix = 'demo:ip:', windowMs = DEMO_IP_RATE_LIMIT_WINDOW_MS) {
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

const demoSessionIpLimiter = rateLimit({
  windowMs: DEMO_IP_RATE_LIMIT_WINDOW_MS,
  limit: DEMO_IP_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  store: new MongoDemoRateLimitStore('demo:ip:', DEMO_IP_RATE_LIMIT_WINDOW_MS),
  keyGenerator: (req: Request) => req.ip || req.socket.remoteAddress || 'unknown',
  handler: (req: Request, res: Response) => {
    const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const retryAfterSeconds = resetTime
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(DEMO_IP_RATE_LIMIT_WINDOW_MS / 1000);

    res.status(429).json({
      success: false,
      error: 'Too many demo sessions created from this IP address. Please try again later.',
      code: 'DEMO_RATE_LIMITED',
      retryAfterSeconds
    });
  }
});

const demoScenarioParamSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{4,64}$/, 'Invalid scenario ID format')
});

const demoEmptyBodySchema = z.object({}).strict().default({});

const demoStartBodySchema = z
  .object({ scenario: z.enum(['standard', 'rare-blood', 'mass-casualty']).optional() })
  .strict()
  .default({});

const router = Router();

router.post('/session', demoSessionIpLimiter, validate(demoEmptyBodySchema), createSession);
router.post(
  '/scenarios/:id/start',
  validate(demoScenarioParamSchema, 'params'),
  requireAuth,
  validate(demoStartBodySchema),
  startScenario
);
router.get(
  '/scenarios/:id/state',
  validate(demoScenarioParamSchema, 'params'),
  requireAuth,
  getScenarioState
);
router.get(
  '/scenarios/:id/audit-verify',
  validate(demoScenarioParamSchema, 'params'),
  requireAuth,
  verifyScenarioAudit
);

export default router;
