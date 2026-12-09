import { NextFunction, Response } from 'express';
import { z } from 'zod';
import {
  AuthenticatedRequest,
  DEMO_FORBIDDEN_MESSAGE,
  isDemoRequestUser
} from '../middlewares/auth.js';
import mongoose from 'mongoose';
import { Donor } from '../models/Donor.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { getRefreshCookieBaseOptions } from './authController.js';
import { RequestModel } from '../models/Request.js';
import { NotificationModel } from '../models/Notification.js';
import { Acceptance } from '../models/Acceptance.js';
import { calculateNextEligibleDate, isDemographicallyEligible } from '../config/cooldown.js';

export const registerDonorSchema = z.object({
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
  gender: z.enum(['male', 'female', 'other']),
  dob: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  weightKg: z.number().min(30).max(250).optional(),
  location: z.object({
    type: z.literal('Point'),
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]) // [lng, lat]
  }),
  city: z.string().trim().min(2),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Valid 6-digit Indian PIN code required'),
  maxTravelKm: z.number().min(1).max(100).default(15),
  lastDonationAt: z.string().datetime().optional(),
  consent: z.object({
    contact: z.literal(true, { errorMap: () => ({ message: 'Consent to contact is required' }) }),
    whatsapp: z.literal(true, { errorMap: () => ({ message: 'Notification consent is required' }) }),
    version: z.string().trim().min(1, 'Consent version is required')
  })
});

export const updateDonorSchema = z.object({
  availability: z.enum(['available', 'paused']).optional(),
  maxTravelKm: z.number().min(1).max(100).optional(),
  city: z.string().trim().min(2).optional(),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Valid 6-digit Indian PIN code required').optional(),
  location: z
    .object({
      type: z.literal('Point'),
      coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
    })
    .optional()
});

export const deleteDonorSchema = z.object({}).strict().default({});

function forwardError(err: unknown, next?: NextFunction): void {
  if (next) {
    next(err);
    return;
  }
  throw err;
}

export async function registerDonor(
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

    if (!user.phoneVerifiedAt) {
      res.status(403).json({
        success: false,
        error: 'Phone number must be OTP-verified before registering as a donor',
        code: 'PHONE_NOT_VERIFIED'
      });
      return;
    }

    const parsedDob = new Date(req.body.dob);

    // Demographic check (age 18-65, weight >= 45 kg)
    const eligibility = isDemographicallyEligible(parsedDob, req.body.weightKg);
    if (!eligibility.eligible) {
      res.status(400).json({
        success: false,
        error: eligibility.reason || 'Donor does not meet demographic eligibility criteria',
        code: 'INELIGIBLE_DONOR'
      });
      return;
    }

    // Calculate next eligible date based on last donation (or today if none)
    const lastDonation = req.body.lastDonationAt ? new Date(req.body.lastDonationAt) : undefined;
    const nextEligibleAt = lastDonation
      ? calculateNextEligibleDate(lastDonation, req.body.gender)
      : new Date();

    // Upsert donor profile
    let donor = await Donor.findOne({ userId: user._id });
    if (donor) {
      res.status(409).json({
        success: false,
        error: 'Donor profile already registered for this user',
        code: 'DONOR_ALREADY_EXISTS'
      });
      return;
    }

    const now = new Date();
    const whatsappConsent = Boolean(req.body.consent.whatsapp);

    donor = await Donor.create({
      userId: user._id,
      bloodGroup: req.body.bloodGroup,
      gender: req.body.gender,
      dob: parsedDob,
      weightKg: req.body.weightKg,
      location: req.body.location,
      city: req.body.city,
      pincode: req.body.pincode,
      maxTravelKm: req.body.maxTravelKm || 15,
      lastDonationAt: lastDonation,
      nextEligibleAt,
      availability: 'available',
      isSeeded: false,
      whatsappVerified: Boolean(whatsappConsent && user.phoneVerifiedAt),
      whatsappOptInAt: whatsappConsent ? now : undefined,
      consent: {
        contact: true,
        whatsapp: whatsappConsent,
        version: req.body.consent.version,
        at: now
      },
      responseScore: 1.0
    });

    // Update user role to donor
    user.role = 'donor';
    await user.save();

    res.status(201).json({
      success: true,
      donor
    });
  } catch (err) {
    forwardError(err, next);
  }
}

export async function updateDonorProfile(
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
    const donor = await Donor.findOneAndUpdate(
      { userId: user._id },
      { $set: req.body },
      { new: true }
    );

    if (!donor) {
      res.status(404).json({
        success: false,
        error: 'Donor profile not found',
        code: 'DONOR_NOT_FOUND'
      });
      return;
    }

    res.status(200).json({ success: true, donor });
  } catch (err) {
    forwardError(err, next);
  }
}

export async function deleteDonorData(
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
    // DPDP Act 2023: Right to withdraw and delete
    await Donor.findOneAndDelete({ userId: user._id });
    user.status = 'banned'; // Or soft delete
    await user.save();
    // End every session for this account.
    await RefreshToken.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } }).exec();
    res.clearCookie('refreshToken', getRefreshCookieBaseOptions());

    res.status(200).json({
      success: true,
      message: 'Your donor record and personal data have been removed'
    });
  } catch (err) {
    forwardError(err, next);
  }
}

// ── Requests near you ───────────────────────────────────────────────────────


const OPEN_FOR_DONORS = new Set(['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED']);

function kmBetween(a?: number[], b?: number[]): number | null {
  if (!a || !b || a.length < 2 || b.length < 2) return null;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

/**
 * The real (non-demo) requests this donor has been alerted to, newest first, with where each
 * stands and how the donor replied. Lets a donor who signs in later see and answer requests
 * near them even if they missed the email.
 */
export async function listMyAlerts(req: AuthenticatedRequest, res: Response, next?: NextFunction): Promise<void> {
  try {
    const donor = await Donor.findOne({ userId: req.user!._id }).lean().exec();
    if (!donor) {
      res.json({ success: true, isDonor: false, alerts: [] });
      return;
    }
    const notifications = await NotificationModel.find({ donorId: donor._id, isDemo: { $ne: true } })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()
      .exec();
    const requestIds = notifications.map((n) => n.requestId);
    const [requests, acceptances] = await Promise.all([
      RequestModel.find({ _id: { $in: requestIds }, isDemo: { $ne: true } }).lean().exec(),
      Acceptance.find({ donorId: donor._id, requestId: { $in: requestIds } }).lean().exec()
    ]);
    const requestById = new Map(requests.map((r) => [String(r._id), r]));
    const acceptanceByRequest = new Map(acceptances.map((a) => [String(a.requestId), a]));

    const seen = new Set<string>();
    const alerts = [];
    for (const n of notifications) {
      const key = String(n.requestId);
      if (seen.has(key)) continue;
      seen.add(key);
      const r = requestById.get(key);
      if (!r) continue;
      const acceptance = acceptanceByRequest.get(key);
      alerts.push({
        requestId: key,
        code: r.code,
        bloodGroup: r.patient?.bloodGroup,
        unitsNeeded: r.unitsNeeded,
        unitsConfirmed: r.unitsConfirmed,
        urgency: r.urgency,
        state: r.state,
        open: OPEN_FOR_DONORS.has(r.state as string),
        hospitalName: r.hospital?.name,
        hospitalAddress: r.hospital?.address,
        distanceKm: kmBetween(donor.location?.coordinates as number[] | undefined, r.hospital?.location?.coordinates as number[] | undefined),
        alertedAt: n.createdAt,
        myResponse: acceptance?.status ?? n.response ?? null
      });
    }
    res.json({ success: true, isDonor: true, alerts });
  } catch (err) {
    if (next) next(err);
    else res.status(500).json({ success: false, error: 'Could not load your requests' });
  }
}

/** Record "not this time" for a request the donor was alerted to. */
export async function declineAlert(req: AuthenticatedRequest, res: Response, next?: NextFunction): Promise<void> {
  try {
    if (!mongoose.isValidObjectId(req.params.requestId)) {
      res.status(400).json({ success: false, error: 'Invalid request id', code: 'INVALID_ID' });
      return;
    }
    const donor = await Donor.findOne({ userId: req.user!._id }).select('_id').lean().exec();
    if (!donor) {
      res.status(404).json({ success: false, error: 'No donor profile', code: 'NOT_A_DONOR' });
      return;
    }
    const updated = await NotificationModel.findOneAndUpdate(
      { donorId: donor._id, requestId: req.params.requestId, isDemo: { $ne: true } },
      { $set: { response: 'DECLINED', respondedAt: new Date() } },
      { new: true }
    ).exec();
    if (!updated) {
      res.status(404).json({ success: false, error: 'You were not alerted to this request', code: 'NOT_NOTIFIED' });
      return;
    }
    res.json({ success: true });
  } catch (err) {
    if (next) next(err);
    else res.status(500).json({ success: false, error: 'Could not record your reply' });
  }
}
