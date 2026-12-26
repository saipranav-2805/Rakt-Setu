import { NextFunction, Response } from 'express';
import { z } from 'zod';
import { customAlphabet } from 'nanoid';
import mongoose from 'mongoose';
import {
  AuthenticatedRequest,
  DEMO_FORBIDDEN_MESSAGE,
  isDemoRequestUser
} from '../middlewares/auth.js';
import { IRequest, RequestModel } from '../models/Request.js';
import { Donor } from '../models/Donor.js';
import { Acceptance } from '../models/Acceptance.js';
import { NotificationModel } from '../models/Notification.js';
import { getCompatibleBloodGroups } from '../constants/bloodCompatibility.js';
import { triggerWave, scheduleRequestExpiry, cancelRequestTimers } from '../services/waveService.js';
import { sseManager } from '../services/sse/sseManager.js';
import { appendAuditEvent } from '../services/audit/hashChain.js';
import { transitionRequestState } from '../services/stateMachine/transition.js';
import { acceptRequestForDonor, declineRequestForDonor } from '../services/acceptance/acceptService.js';
import { verifyRespondToken } from '../services/acceptance/respondToken.js';
import { TERMINAL_STATES } from '../constants/requestStates.js';
import { emailRequesterUpdate } from '../services/email/notify.js';
import { logger } from '../utils/logger.js';

const generateRequestCodeSuffix = customAlphabet('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 6);

const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
const REQUEST_CODE_REGEX = /^(RS|DM)-[A-Z0-9][A-Z0-9-]{2,24}$/i;

export const requestCodeParamSchema = z.object({
  code: z.string().trim().regex(REQUEST_CODE_REGEX, 'Invalid request code format')
});

export const requestIdParamSchema = z.object({
  id: z
    .string()
    .trim()
    .refine(
      (val) => OBJECT_ID_REGEX.test(val) || REQUEST_CODE_REGEX.test(val),
      'Invalid request ID or tracking code'
    )
});

export const streamQuerySchema = z.object({
  lastEventId: z.string().trim().max(128).optional()
});

export const acceptRequestQuerySchema = z.object({
  t: z.string().trim().min(20).max(1024).optional()
});

export const acceptRequestSchema = z.object({
  screeningAnswers: z
    .record(z.string().max(64), z.union([z.boolean(), z.string().max(200), z.number()]))
    .optional()
});

export const closeRequestSchema = z.object({
  state: z.enum(['FULFILLED', 'CANCELLED']).optional(),
  reason: z.string().trim().min(1, 'Reason cannot be empty').max(500).optional()
});

export const reportRequestSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(3, 'Reason must be at least 3 characters')
    .max(500, 'Reason cannot exceed 500 characters')
});

export const simulateAcceptSchema = z.object({}).strict().default({});

export const createRequestSchema = z.object({
  patient: z.object({
    age: z.number().min(0).max(120),
    gender: z.enum(['male', 'female', 'other']),
    bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])
  }),
  unitsNeeded: z.number().int().min(1).max(20),
  hospital: z.object({
    name: z.string().trim().min(2).max(200),
    address: z.string().trim().min(5).max(500),
    location: z.object({
      type: z.literal('Point'),
      coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
    })
  }),
  urgency: z.enum(['critical', 'urgent', 'planned']).default('urgent'),
  exactMatchOnly: z.boolean().default(false),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, 'Invalid idempotency key').optional()
});

function forwardError(err: unknown, next?: NextFunction): void {
  if (next) {
    next(err);
    return;
  }
  throw err;
}

export async function createEmergencyRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    if (isDemoRequestUser(req)) {
      res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE, code: 'DEMO_FORBIDDEN' });
      return;
    }

    const user = req.user!;
    const body = req.body;

    const findEarlierSubmission = () =>
      body.idempotencyKey
        ? RequestModel.findOne({ requesterId: user._id, idempotencyKey: body.idempotencyKey })
        : null;

    const earlier = await findEarlierSubmission();
    if (earlier) {
      res.status(200).json({ success: true, request: earlier });
      return;
    }

    // Auto-expand compatible blood groups
    const compatibleGroups = getCompatibleBloodGroups(body.patient.bloodGroup, body.exactMatchOnly);

    // Short public tracking code (e.g. RS-8X2F9A)
    const code = `RS-${generateRequestCodeSuffix()}`;

    // Default expiry: 24h for urgent/planned, 6h for critical
    const expiryHours = body.urgency === 'critical' ? 6 : 24;
    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

    let request: IRequest;
    try {
      request = await RequestModel.create({
        code,
        requesterId: user._id,
        patient: body.patient,
        unitsNeeded: body.unitsNeeded,
        unitsConfirmed: 0,
        hospital: body.hospital,
        urgency: body.urgency,
        compatibleGroups,
        state: 'OPEN',
        currentWave: 0,
        radiusKm: 5,
        expiresAt,
        message: `Urgent need for ${body.unitsNeeded} unit(s) of ${body.patient.bloodGroup} at ${body.hospital.name}`,
        ...(body.idempotencyKey ? { idempotencyKey: body.idempotencyKey } : {})
      });
    } catch (err: any) {
      // Two copies arrived together and the other one was stored first.
      const winner = err?.code === 11000 ? await findEarlierSubmission() : null;
      if (!winner) throw err;
      res.status(200).json({ success: true, request: winner });
      return;
    }

    // Append audit event
    await appendAuditEvent({
      requestId: request._id,
      actor: user._id.toString(),
      type: 'REQUEST_CREATED',
      payload: { code, unitsNeeded: body.unitsNeeded, bloodGroup: body.patient.bloodGroup }
    });

    if ((user as { email?: string }).email) {
      void emailRequesterUpdate({
        to: (user as { email?: string }).email as string,
        requestCode: code,
        headline: 'Your blood request is live',
        detail: `We are alerting nearby ${body.patient.bloodGroup}-compatible donors for ${body.unitsNeeded} unit(s) at ${body.hospital.name}.`
      });
    }

    // Send wave 1 right away and schedule the expiry
    triggerWave(request._id.toString(), 1).catch((err) => {
      logger.error(`[RequestController] Failed to trigger Wave 1 for ${request._id}`, err);
    });
    scheduleRequestExpiry(request._id.toString(), expiresAt);

    res.status(201).json({
      success: true,
      request
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Public Request View (masked donor data)
 */
export async function getPublicRequestByCode(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const code = req.params.code as string;
    const request = await RequestModel.findOne({ code }).populate('requesterId', 'name');

    if (!request) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }

    // Fetch acceptances
    const acceptances = await Acceptance.find({ requestId: request._id }).populate({
      path: 'donorId',
      populate: { path: 'userId', select: 'name phone' }
    });

    const isDemoCaller = isDemoRequestUser(req);
    const isRequester =
      Boolean(req.user) &&
      !(isDemoCaller && !request.isDemo) &&
      ((request.requesterId as any)?._id
        ? req.user!._id.toString() === (request.requesterId as any)._id.toString()
        : req.user!._id.toString() === request.requesterId.toString());

    // Mask donor contact details unless user is the authenticated requester
    const maskedAcceptances = acceptances.map((acc: any) => {
      const donorUser = acc.donorId?.userId;
      const isRevealed = isRequester && acc.status === 'ACCEPTED';

      return {
        id: acc._id,
        status: acc.status,
        acceptedAt: acc.acceptedAt,
        donorFirstName: donorUser?.name ? donorUser.name.split(' ')[0] : 'Donor',
        bloodGroup: acc.donorId?.bloodGroup,
        contactUnlocked: isRevealed,
        phone: isRevealed ? donorUser?.phone : undefined
      };
    });

    res.status(200).json({
      success: true,
      request: {
        id: request._id,
        code: request.code,
        patient: request.patient,
        unitsNeeded: request.unitsNeeded,
        unitsConfirmed: request.unitsConfirmed,
        hospital: request.hospital,
        urgency: request.urgency,
        state: request.state,
        currentWave: request.currentWave,
        radiusKm: request.radiusKm,
        expiresAt: request.expiresAt,
        isDemo: Boolean(request.isDemo),
        acceptances: maskedAcceptances
      }
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Donor decline from the signed respond link (or a signed-in donor account). Mirrors acceptRequest:
 * the donor must have been notified for this request.
 */
export async function declineRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const token = typeof req.query.t === 'string' ? req.query.t : undefined;

    const targetReq = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });
    if (!targetReq) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }

    let donor = null;
    let donorUser: any = null;
    if (token) {
      const payload = verifyRespondToken(token);
      if (!payload || payload.requestId !== targetReq._id.toString()) {
        res.status(403).json({
          success: false,
          error: 'This response link is invalid or has expired',
          code: 'INVALID_RESPOND_TOKEN'
        });
        return;
      }
      donor = await Donor.findById(payload.donorId).populate('userId');
      if (donor) donorUser = donor.userId;
    } else if (req.user) {
      donor = await Donor.findOne({ userId: req.user._id });
      donorUser = req.user;
    } else {
      res.status(401).json({
        success: false,
        error: 'Sign in or use the link you were sent to respond',
        code: 'AUTH_REQUIRED'
      });
      return;
    }
    if (!donor) {
      res.status(404).json({ success: false, error: 'Donor profile required', code: 'DONOR_NOT_FOUND' });
      return;
    }

    const notif = await NotificationModel.findOne({ requestId: targetReq._id, donorId: donor._id });
    if (!notif) {
      res.status(403).json({ success: false, error: 'You were not notified about this request', code: 'NOT_NOTIFIED' });
      return;
    }

    const result = await declineRequestForDonor({ donor, donorUser, notificationId: notif._id });
    res.status(200).json({ success: true, ...(result.alreadyResponded ? { alreadyResponded: true } : {}) });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Donor acceptance. The donor is identified either by a logged-in donor account or by the
 * signed token in the respond link they were sent. In both cases the donor must actually
 * have been notified for this request, so nobody can accept on someone else's behalf.
 */
export async function acceptRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const { screeningAnswers } = req.body;
    const token = typeof req.query.t === 'string' ? req.query.t : undefined;

    const targetReq = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });

    if (!targetReq) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }
    const id = targetReq._id.toString();

    let donor = null;
    let donorUser: any = null;

    if (token) {
      const payload = verifyRespondToken(token);
      if (!payload || payload.requestId !== id) {
        res.status(403).json({
          success: false,
          error: 'This response link is invalid or has expired',
          code: 'INVALID_RESPOND_TOKEN'
        });
        return;
      }
      donor = await Donor.findById(payload.donorId).populate('userId');
      if (donor) donorUser = donor.userId;
    } else if (req.user) {
      donor = await Donor.findOne({ userId: req.user._id });
      donorUser = req.user;
    } else {
      res.status(401).json({
        success: false,
        error: 'Sign in or use the link you were sent to respond',
        code: 'AUTH_REQUIRED'
      });
      return;
    }

    if (!donor || !donorUser) {
      res.status(404).json({
        success: false,
        error: 'Donor profile required to accept',
        code: 'DONOR_NOT_FOUND'
      });
      return;
    }

    const wasNotified = await NotificationModel.exists({ requestId: targetReq._id, donorId: donor._id });
    if (!wasNotified) {
      res.status(403).json({
        success: false,
        error: 'You were not notified about this request',
        code: 'NOT_NOTIFIED'
      });
      return;
    }

    const result = await acceptRequestForDonor({
      requestIdOrCode: id,
      donor,
      donorUser,
      screeningAnswers
    });

    if (!result.success) {
      res.status(result.statusCode || 400).json({
        success: false,
        error: result.error || 'Unable to process acceptance',
        code: 'ACCEPTANCE_FAILED'
      });
      return;
    }

    res.status(200).json({
      success: true,
      status: result.status,
      ...(result.alreadyResponded ? { alreadyResponded: true } : {}),
      message: result.message
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Requester marks request closed / fulfilled / cancelled
 */
export async function closeRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const { reason, state } = req.body;
    const user = req.user!;

    const request = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });

    if (!request) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }

    if (isDemoRequestUser(req)) {
      if (
        !request.isDemo ||
        (request.demoScenarioId && req.auth?.scenarioId && request.demoScenarioId !== req.auth.scenarioId)
      ) {
        res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE, code: 'DEMO_FORBIDDEN' });
        return;
      }
      if (request.requesterId.toString() !== user._id.toString()) {
        res.status(403).json({
          success: false,
          error: 'Only the requester can close this request',
          code: 'FORBIDDEN'
        });
        return;
      }
    } else if (request.requesterId.toString() !== user._id.toString()) {
      res.status(403).json({
        success: false,
        error: 'Only the requester can close this request',
        code: 'FORBIDDEN'
      });
      return;
    }

    const targetState = state === 'CANCELLED' ? 'CANCELLED' : 'FULFILLED';
    // Go through the state machine so illegal moves are refused and the change is audited.
    const result = await transitionRequestState({
      requestId: request._id.toString(),
      targetState,
      actor: user._id.toString(),
      ...(reason ? { reason: String(reason) } : {})
    });
    if (!result.success || !result.request) {
      res.status(409).json({
        success: false,
        error: `This request is already ${request.state.toLowerCase().replace(/_/g, ' ')} and cannot be changed to ${targetState.toLowerCase()}.`,
        code: 'INVALID_STATE_TRANSITION'
      });
      return;
    }
    cancelRequestTimers(request._id.toString());

    sseManager.broadcastToRequest(request._id.toString(), {
      type: 'REQUEST_CLOSED',
      payload: { state: result.request.state, reason }
    });

    res.status(200).json({ success: true, request: result.request });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Report suspicious request (Abuse prevention - auto pause after threshold)
 */
export async function reportSuspiciousRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const user = req.user;
    const { reason } = req.body;

    const request = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });

    if (!request) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }

    await appendAuditEvent({
      requestId: request._id,
      actor: user ? user._id.toString() : 'ANONYMOUS_REPORTER',
      type: 'REQUEST_REPORTED',
      payload: { reason }
    });

    res.status(200).json({
      success: true,
      message: 'Report submitted. Our moderation team is reviewing this request.'
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Live SSE Stream Endpoint for Requesters
 */
export async function streamRequestUpdates(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const targetReq = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });

    const targetId = targetReq ? targetReq._id.toString() : idOrCode;
    const clientId = `client_${Date.now()}_${Math.random().toString(36).substring(7)}`;
    const lastEventId =
      req.header('last-event-id') ||
      (typeof req.query.lastEventId === 'string' ? req.query.lastEventId : undefined);

    sseManager.addClient(clientId, targetId, res, lastEventId);
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Demo-only: let one seeded donor who was already notified accept the request, so a visitor
 * can watch the real acceptance pipeline run without waiting for scripted behaviour.
 */
export async function executeSimulatedAcceptance(requestIdOrCode: string): Promise<any> {
  const targetReq = mongoose.isValidObjectId(requestIdOrCode)
    ? await RequestModel.findById(requestIdOrCode)
    : await RequestModel.findOne({ code: requestIdOrCode });

  if (!targetReq) return { success: false, statusCode: 404, error: 'Request not found' };
  if (targetReq.isDemo !== true) {
    return { success: false, statusCode: 403, error: 'Simulation is only available for demo requests' };
  }
  if (targetReq.unitsConfirmed >= targetReq.unitsNeeded || TERMINAL_STATES.includes(targetReq.state)) {
    return { success: false, statusCode: 400, error: 'Request already filled or in terminal state' };
  }

  const notified = await NotificationModel.find({ requestId: targetReq._id }).select('donorId').lean();
  const alreadyResponded = await Acceptance.find({ requestId: targetReq._id }).select('donorId').lean();
  const responded = new Set(alreadyResponded.map((a) => String(a.donorId)));
  const candidateIds = notified.map((n) => n.donorId).filter((d) => !responded.has(String(d)));

  const donor = await Donor.findOne({ _id: { $in: candidateIds }, isSeeded: true }).populate('userId');
  if (!donor) return { success: false, statusCode: 404, error: 'No notified donor left to respond' };
  const donorUser = donor.userId as any;

  const result = await acceptRequestForDonor({
    requestIdOrCode: targetReq._id.toString(),
    donor,
    donorUser,
    screeningAnswers: { feelingWell: true, noFever: true, noMeds: true, weightOk: true }
  });
  if (!result.success) return result;

  return {
    success: true,
    status: result.status,
    donorFirstName: (donorUser?.name || 'Verified Donor').split(' ')[0],
    bloodGroup: donor.bloodGroup,
    unitsConfirmed: result.unitsConfirmed,
    requestState: result.requestState
  };
}

/**
 * Endpoint behind the "simulate a donor response" button. Requires the demo requester who owns the request.
 */
export async function simulateDonorAcceptance(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const target = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode).select('requesterId isDemo')
      : await RequestModel.findOne({ code: idOrCode }).select('requesterId isDemo');
    if (!target) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }
    if (!req.user || target.requesterId.toString() !== req.user._id.toString()) {
      res.status(403).json({ success: false, error: 'Only the requester can simulate responses', code: 'FORBIDDEN' });
      return;
    }
    const result = await executeSimulatedAcceptance(idOrCode);
    if (!result.success) {
      res.status(result.statusCode || 400).json({
        success: false,
        error: result.error || 'Simulation failed',
        code: result.statusCode === 404 ? 'NO_DONOR_AVAILABLE' : 'SIMULATION_FAILED'
      });
      return;
    }
    res.status(200).json(result);
  } catch (err) {
    forwardError(err, next);
  }
}
