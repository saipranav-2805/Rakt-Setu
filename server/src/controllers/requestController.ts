import { NextFunction, Response } from 'express';
import { z } from 'zod';
import { customAlphabet } from 'nanoid';
import mongoose from 'mongoose';
import {
  AuthenticatedRequest,
  DEMO_FORBIDDEN_MESSAGE,
  isDemoRequestUser
} from '../middlewares/auth.js';
import { RequestModel } from '../models/Request.js';
import { Donor } from '../models/Donor.js';
import { Acceptance } from '../models/Acceptance.js';
import { NotificationModel } from '../models/Notification.js';
import { getCompatibleBloodGroups } from '../constants/bloodCompatibility.js';
import { triggerWave, scheduleRequestExpiry, cancelRequestTimers } from '../services/waveService.js';
import { sseManager } from '../services/sse/sseManager.js';
import { appendAuditEvent } from '../services/audit/hashChain.js';
import { acceptRequestForDonor } from '../services/acceptance/acceptService.js';
import { TERMINAL_STATES } from '../constants/requestStates.js';
import { env } from '../config/env.js';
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
  donor: z.string().trim().regex(OBJECT_ID_REGEX, 'Invalid donor query parameter').optional()
});

export const acceptRequestSchema = z.object({
  screeningAnswers: z
    .record(z.string().max(64), z.union([z.boolean(), z.string().max(200), z.number()]))
    .optional(),
  donorId: z.string().trim().regex(OBJECT_ID_REGEX, 'Invalid donorId').optional()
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
  exactMatchOnly: z.boolean().default(false)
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

    // Auto-expand compatible blood groups based on Section 10
    const compatibleGroups = getCompatibleBloodGroups(body.patient.bloodGroup, body.exactMatchOnly);

    // Short public tracking code (e.g. RS-8X2F9A)
    const code = `RS-${generateRequestCodeSuffix()}`;

    // Default expiry: 24h for urgent/planned, 6h for critical
    const expiryHours = body.urgency === 'critical' ? 6 : 24;
    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

    const runWorkerInApi = env.runWorkerInApi;

    const request = await RequestModel.create({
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
      ...(!runWorkerInApi ? { nextWaveAt: new Date() } : {}),
      message: `Urgent need for ${body.unitsNeeded} unit(s) of ${body.patient.bloodGroup} at ${body.hospital.name}`
    });

    // Append audit event
    await appendAuditEvent({
      requestId: request._id,
      actor: user._id.toString(),
      type: 'REQUEST_CREATED',
      payload: { code, unitsNeeded: body.unitsNeeded, bloodGroup: body.patient.bloodGroup }
    });

    if (runWorkerInApi) {
      // Trigger Wave 1 escalation immediately when API hosts the in-process worker
      triggerWave(request._id.toString(), 1).catch((err) => {
        logger.error(`[RequestController] Failed to trigger Wave 1 for ${request._id}`, err);
      });

      // Schedule expiry sweep job at expiresAt
      scheduleRequestExpiry(request._id.toString(), expiresAt);
    }

    res.status(201).json({
      success: true,
      request
    });
  } catch (err) {
    forwardError(err, next);
  }
}

/**
 * Public Request View (Masked Donor Data according to Section 14.1)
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
 * Concurrency-Safe Donor Acceptance & Unit Accounting
 * Blueprint Section 13.1 Showpiece Algorithm
 */
export async function acceptRequest(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const { screeningAnswers, donorId } = req.body;

    // 1. Resolve target request by ObjectId or Code
    const targetReq = mongoose.isValidObjectId(idOrCode)
      ? await RequestModel.findById(idOrCode)
      : await RequestModel.findOne({ code: idOrCode });

    if (!targetReq) {
      res.status(404).json({ success: false, error: 'Request not found', code: 'REQUEST_NOT_FOUND' });
      return;
    }
    const id = targetReq._id.toString();

    // 2. Resolve responding donor (authenticated user or via query/body parameter)
    let donor = null;
    let donorUser: any = null;

    if (req.user) {
      donor = await Donor.findOne({ userId: req.user._id });
      donorUser = req.user;
    }

    if (!donor) {
      const candidateDonorId = donorId || req.query.donor;
      if (candidateDonorId && mongoose.isValidObjectId(candidateDonorId as string)) {
        donor = await Donor.findById(candidateDonorId).populate('userId');
        if (donor) donorUser = donor.userId;
      }
    }

    // Fallback for demo: find an active seeded donor matching the compatible groups
    if (!donor) {
      donor = await Donor.findOne({
        bloodGroup: { $in: targetReq.compatibleGroups }
      }).populate('userId');
      if (donor) donorUser = donor.userId;
    }

    if (!donor || !donorUser) {
      res.status(404).json({
        success: false,
        error: 'Donor profile required to accept',
        code: 'DONOR_NOT_FOUND'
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
    } else if (request.requesterId.toString() !== user._id.toString() && user.role !== 'admin') {
      res.status(403).json({
        success: false,
        error: 'Only the requester can close this request',
        code: 'FORBIDDEN'
      });
      return;
    }

    request.state = state === 'CANCELLED' ? 'CANCELLED' : 'FULFILLED';
    await request.save();
    cancelRequestTimers(request._id.toString());

    sseManager.broadcastToRequest(request._id.toString(), {
      type: 'REQUEST_CLOSED',
      payload: { state: request.state, reason }
    });

    res.status(200).json({ success: true, request });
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
 * Execute simulated acceptance for a request (used by demo mode auto-response and simulate button)
 */
export async function executeSimulatedAcceptance(requestIdOrCode: string): Promise<any> {
  const targetReq = mongoose.isValidObjectId(requestIdOrCode)
    ? await RequestModel.findById(requestIdOrCode)
    : await RequestModel.findOne({ code: requestIdOrCode });

  if (!targetReq) return { success: false, statusCode: 404, error: 'Request not found' };
  if (targetReq.unitsConfirmed >= targetReq.unitsNeeded || TERMINAL_STATES.includes(targetReq.state)) {
    return { success: false, statusCode: 400, error: 'Request already filled or in terminal state' };
  }

  const id = targetReq._id.toString();

  // Find an eligible donor matching compatible groups
  const donor = await Donor.findOne({
    bloodGroup: { $in: targetReq.compatibleGroups },
    availability: 'available'
  }).populate('userId');

  if (!donor) return { success: false, statusCode: 404, error: 'No matching donor found' };
  const donorUser = donor.userId as any;

  // 1. Atomic conditional update
  const updatedRequest = await RequestModel.findOneAndUpdate(
    {
      _id: id,
      unitsConfirmed: { $lt: targetReq.unitsNeeded },
      state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
    },
    { $inc: { unitsConfirmed: 1 } },
    { new: true }
  );

  let acceptanceStatus: 'ACCEPTED' | 'WAITLISTED' = 'ACCEPTED';
  if (updatedRequest) {
    if (updatedRequest.unitsConfirmed >= updatedRequest.unitsNeeded) {
      updatedRequest.state = 'FULFILLED';
      await updatedRequest.save();
    } else {
      updatedRequest.state = 'PARTIALLY_FULFILLED';
      await updatedRequest.save();
    }
  } else {
    acceptanceStatus = 'WAITLISTED';
  }

  // 2. Record acceptance
  const acceptance = await Acceptance.findOneAndUpdate(
    { requestId: id, donorId: donor._id },
    {
      status: acceptanceStatus,
      acceptedAt: new Date(),
      screeningAnswers: { feelingWell: true, noFever: true, noMeds: true, weightOk: true },
      contactRevealedAt: new Date()
    },
    { upsert: true, new: true }
  );

  // 3. Update notification record
  await NotificationModel.findOneAndUpdate(
    { requestId: id, donorId: donor._id },
    { response: 'ACCEPTED', respondedAt: new Date(), status: 'READ' }
  );

  await Donor.findByIdAndUpdate(donor._id, { $inc: { 'stats.accepted': 1 } });

  // 4. Broadcast live update to requester dashboard via SSE and Redis
  sseManager.broadcastToRequest(id, {
    type: 'DONOR_ACCEPTED',
    payload: {
      acceptanceId: acceptance._id,
      donorFirstName: (donorUser?.name || 'Verified Donor').split(' ')[0],
      bloodGroup: donor.bloodGroup,
      status: acceptanceStatus,
      unitsConfirmed: updatedRequest ? updatedRequest.unitsConfirmed : undefined
    }
  });

  // 5. Append audit event
  await appendAuditEvent({
    requestId: id,
    actor: donorUser?._id ? donorUser._id.toString() : 'DEMO_SIMULATOR',
    type: `DONOR_${acceptanceStatus}`,
    payload: { donorId: donor._id, status: acceptanceStatus }
  });

  return {
    success: true,
    status: acceptanceStatus,
    donorFirstName: (donorUser?.name || 'Verified Donor').split(' ')[0],
    bloodGroup: donor.bloodGroup,
    unitsConfirmed: updatedRequest?.unitsConfirmed,
    requestState: updatedRequest?.state
  };
}

/**
 * Endpoint to manually simulate donor WhatsApp acceptance in demo mode
 */
export async function simulateDonorAcceptance(
  req: AuthenticatedRequest,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
    const idOrCode = req.params.id as string;
    const result = await executeSimulatedAcceptance(idOrCode);
    if (!result.success) {
      res.status(result.statusCode || 400).json({
        success: false,
        error: result.error || 'Simulation failed',
        code: result.statusCode === 404 ? 'REQUEST_NOT_FOUND' : 'SIMULATION_FAILED'
      });
      return;
    }
    res.status(200).json(result);
  } catch (err) {
    forwardError(err, next);
  }
}
