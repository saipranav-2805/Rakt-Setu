import { NextFunction, Response } from 'express';
import { z } from 'zod';
import {
  AuthenticatedRequest,
  DEMO_FORBIDDEN_MESSAGE,
  isDemoRequestUser
} from '../middlewares/auth.js';
import { RequestModel } from '../models/Request.js';
import { User } from '../models/User.js';
import { appendAuditEvent } from '../services/audit/hashChain.js';
import { maskPhone } from '../utils/phone.js';

export const adminRequestsQuerySchema = z
  .object({
    includeDemo: z.enum(['true', 'false']).optional(),
    demoOnly: z.enum(['true', 'false']).optional(),
    flagged: z.enum(['true', 'false']).optional()
  })
  .strict();

export const banUserParamSchema = z.object({
  id: z.string().trim().regex(/^[0-9a-fA-F]{24}$/, 'Invalid user ID format')
});

export const banUserSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Ban reason must be at least 3 characters')
      .max(500, 'Ban reason cannot exceed 500 characters')
      .optional()
  })
  .strict();

function forwardError(err: unknown, next?: NextFunction): void {
  if (next) {
    next(err);
    return;
  }
  throw err;
}

/**
 * Admin Moderation Queue (Section 15)
 * Returns flagged and high-risk requests
 */
export async function getFlaggedRequests(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    if (isDemoRequestUser(req)) {
      res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE, code: 'DEMO_FORBIDDEN' });
      return;
    }

    const demoOnly = String(req.query.demoOnly || '').toLowerCase() === 'true';
    const includeDemo = String(req.query.includeDemo || '').toLowerCase() === 'true';

    const filter: Record<string, any> = {
      $or: [{ riskScore: { $gte: 50 } }, { state: 'VERIFYING' }]
    };

    if (demoOnly) {
      filter.isDemo = true;
    } else if (!includeDemo) {
      filter.isDemo = { $ne: true };
    }

    const requests = await RequestModel.find(filter)
      .populate('requesterId', 'name phone trustScore')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      requests
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Ban abusive user (Section 15)
 */
export async function banUser(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    if (isDemoRequestUser(req)) {
      res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE, code: 'DEMO_FORBIDDEN' });
      return;
    }

    const id = req.params.id as string;
    const { reason } = req.body;
    const admin = req.user!;

    const user = await User.findById(id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found', code: 'USER_NOT_FOUND' });
      return;
    }

    user.status = 'banned';
    await user.save();

    // Cancel any active requests by this user
    await RequestModel.updateMany(
      { requesterId: user._id, state: { $in: ['DRAFT', 'VERIFYING', 'OPEN', 'MATCHING'] } },
      { $set: { state: 'REJECTED' } }
    );

    await appendAuditEvent({
      actor: admin._id.toString(),
      type: 'USER_BANNED',
      payload: { bannedUserId: user._id, reason: reason || 'Platform violation' }
    });

    res.status(200).json({
      success: true,
      message: `User ${maskPhone(user.phone)} has been banned.`
    });
  } catch (err) {
    forwardError(err, next);
  }
}
