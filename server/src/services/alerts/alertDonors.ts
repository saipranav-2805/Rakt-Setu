import { Types } from 'mongoose';
import { env } from '../../config/env.js';
import { Donor, IDonor } from '../../models/Donor.js';
import { INotification, NotificationModel } from '../../models/Notification.js';
import { IRequest } from '../../models/Request.js';
import { logger } from '../../utils/logger.js';
import { maskPhone } from '../../utils/phone.js';
import { signRespondToken } from '../acceptance/respondToken.js';
import type { DemoNotifiedDonorEntry } from '../demo/demoService.js';
import { emailDonorAlert } from '../email/notify.js';
import { getMockNotificationProvider } from '../notifications/index.js';

/** Alerts sent at the same time: quick for a wave, gentle on the email provider's free tier. */
export const ALERT_BATCH_SIZE = 5;

export interface DonorToAlert {
  donor: IDonor;
  distanceKm: number;
}

export interface AlertResult {
  /** One entry per alerted donor, best match first, for the live page. */
  notifications: Array<Record<string, any>>;
  demoDonors: DemoNotifiedDonorEntry[];
}

/**
 * Record and send the alerts for one wave, a small batch at a time. Each batch is recorded just
 * before it is sent: a donor with a record is never picked again, so recording the whole wave up
 * front would leave donors unalerted for good if the server stopped halfway.
 */
export async function alertDonors(
  request: IRequest,
  waveNumber: number,
  donors: DonorToAlert[]
): Promise<AlertResult> {
  const result: AlertResult = { notifications: [], demoDonors: [] };
  if (donors.length === 0) return result;

  const withUsers = await Donor.find({ _id: { $in: donors.map((d) => d.donor._id) } }).populate('userId');
  const donorById = new Map(withUsers.map((d) => [String(d._id), d]));

  for (let i = 0; i < donors.length; i += ALERT_BATCH_SIZE) {
    const batch = donors.slice(i, i + ALERT_BATCH_SIZE);
    const recorded = await recordBatch(request, waveNumber, batch);

    const sent = await Promise.all(
      batch.map(async ({ donor, distanceKm }) => {
        const notif = recorded.get(String(donor._id));
        if (!notif) return null;
        try {
          return await sendAlert(request, waveNumber, donorById.get(String(donor._id)) ?? donor, distanceKm, notif);
        } catch (err) {
          await NotificationModel.updateOne({ _id: notif._id }, { $set: { status: 'FAILED' } }).catch(() => {});
          logger.warn(`[Alerts] Skipping donor ${donor._id}`, err);
          return null;
        }
      })
    );

    for (const entry of sent) {
      if (!entry) continue;
      result.notifications.push(entry.notification);
      if (entry.demoDonor) result.demoDonors.push(entry.demoDonor);
    }
  }
  return result;
}

/** Create the batch's notification records. Returns the ones that were stored, by donor id. */
async function recordBatch(
  request: IRequest,
  waveNumber: number,
  batch: DonorToAlert[]
): Promise<Map<string, INotification>> {
  const rows = batch.map(({ donor }) => ({
    requestId: request._id,
    donorId: donor._id,
    wave: waveNumber,
    channel: 'email',
    status: 'QUEUED',
    ...(request.isDemo
      ? { isDemo: true, demoScenarioId: request.demoScenarioId, demoExpiresAt: request.demoExpiresAt }
      : {})
  }));

  let stored: INotification[];
  try {
    stored = (await NotificationModel.insertMany(rows, { ordered: false })) as unknown as INotification[];
  } catch (err: any) {
    // Unordered inserts keep going past a bad row (such as a donor already alerted for this
    // request), so the rest of the batch was stored and still goes out.
    stored = err?.insertedDocs ?? [];
    logger.warn(`[Alerts] Recorded ${stored.length} of ${batch.length} alerts for request ${request._id}`, err);
  }

  if (stored.length > 0) {
    await Donor.updateMany(
      { _id: { $in: stored.map((n) => n.donorId) } },
      { $inc: { 'stats.notified': 1 } }
    ).catch((err) => logger.warn('[Alerts] Could not update donor alert counts', err));
  }
  return new Map(stored.map((n) => [String(n.donorId), n]));
}

async function sendAlert(
  request: IRequest,
  waveNumber: number,
  donor: IDonor,
  distanceKm: number,
  notif: INotification
): Promise<{ notification: Record<string, any>; demoDonor?: DemoNotifiedDonorEntry }> {
  const donorId = String(donor._id);
  const user = donor.userId as unknown as
    | { _id?: Types.ObjectId; name?: string; phone?: string; email?: string }
    | undefined;
  const token = signRespondToken({ requestId: String(request._id), donorId });
  const alert = {
    donorName: user?.name,
    bloodGroup: request.patient.bloodGroup,
    hospitalName: request.hospital.name,
    distanceKm,
    requestCode: request.code,
    requestLink: `${env.appBaseUrl.replace(/\/$/, '')}/respond/${request.code}?t=${token}`,
    urgency: request.urgency
  };

  // Alerts go out by email only. Demo and seeded (synthetic) donors are never contacted:
  // their alert is simulated by the mock provider and recorded like a real one.
  let outcome: { success: boolean; providerMessageId?: string } = { success: false };
  if (request.isDemo === true || donor.isSeeded === true) {
    outcome = await getMockNotificationProvider().sendBloodRequestAlert({ ...alert, toPhone: user?.phone ?? '' });
  } else if (user?.email) {
    outcome = await emailDonorAlert({ ...alert, to: user.email });
    if (!outcome.success) logger.warn(`[Alerts] Email alert failed for donor ${donorId}`);
  }
  // Without an email there is no way to reach the donor. They still see the request under
  // "Requests near you" when they sign in.

  const status = outcome.success ? 'SENT' : 'FAILED';
  await NotificationModel.updateOne(
    { _id: notif._id },
    {
      $set: {
        status,
        ...(outcome.success ? { sentAt: new Date() } : {}),
        ...(outcome.success && outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {})
      }
    }
  );

  const firstName = user?.name ? user.name.split(' ')[0] : 'Donor';
  return {
    notification: {
      id: String(notif._id),
      donorId,
      donorFirstName: firstName,
      firstName,
      bloodGroup: donor.bloodGroup,
      distanceKm,
      coordinates: donor.location?.coordinates,
      wave: waveNumber,
      status,
      response: notif.response,
      phoneMasked: user?.phone ? maskPhone(user.phone) : undefined,
      createdAt: notif.createdAt
    },
    ...(request.isDemo === true && user?._id
      ? {
          demoDonor: {
            donor,
            donorUser: { _id: user._id, name: user.name, phone: user.phone },
            notificationId: notif._id
          } as DemoNotifiedDonorEntry
        }
      : {})
  };
}
