import { signRespondToken } from './acceptance/respondToken.js';
import { emailDonorAlert } from './email/notify.js';
import cron, { ScheduledTask } from 'node-cron';
import { RequestModel } from '../models/Request.js';
import { NotificationModel } from '../models/Notification.js';
import { Donor } from '../models/Donor.js';
import { findEligibleCandidates } from './matching/candidateQuery.js';
import { rankCandidates, DonorRankingInput } from './matching/ranking.js';
import { WAVE_SCHEDULE, getWaveDelayMs } from '../constants/waves.js';
export { WAVE_SCHEDULE, WAVE_SCHEDULE as WAVE_CONFIG };
export type { WaveConfig } from '../constants/waves.js';
import { TERMINAL_STATES } from '../constants/requestStates.js';
import { OVER_NOTIFICATION_MULTIPLIER } from '../config/ranking.js';
import { env } from '../config/env.js';
import { sseManager } from './sse/sseManager.js';
import { appendAuditEvent } from './audit/hashChain.js';
import { getMockNotificationProvider, sendAlertToDonor } from './notifications/index.js';
import {
  DemoNotifiedDonorEntry,
  DemoRankedCandidateSnapshot,
  recordDemoWaveRanking,
  runDemoScenarioWaveBehavior
} from './demo/demoService.js';
import { maskPhone } from '../utils/phone.js';

interface ScheduledWaveEntry {
  timer: NodeJS.Timeout;
  waveKey: string;
}

const ACTIVE_REQUEST_STATES = ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] as const;

// In-memory active timer registries (cleared before overwrite and on cancel/shutdown)
const activeWaveTimers = new Map<string, ScheduledWaveEntry>();
const activeExpiryTimers = new Map<string, NodeJS.Timeout>();
const activeAutoSimTimers = new Map<string, NodeJS.Timeout>();
const inFlightWaveTriggers = new Set<string>();

let schedulerCronTask: ScheduledTask | null = null;
let activeReconcilePromise: Promise<{
  expiredCount: number;
  resumedCount: number;
  scheduledWaveKeys: string[];
}> | null = null;

function clearWaveTimer(requestId: string): void {
  const existing = activeWaveTimers.get(requestId);
  if (existing) {
    clearTimeout(existing.timer);
    activeWaveTimers.delete(requestId);
  }
}

function clearExpiryTimer(requestId: string): void {
  const existing = activeExpiryTimers.get(requestId);
  if (existing) {
    clearTimeout(existing);
    activeExpiryTimers.delete(requestId);
  }
}

function clearAutoSimTimer(requestId: string): void {
  const existing = activeAutoSimTimers.get(requestId);
  if (existing) {
    clearTimeout(existing);
    activeAutoSimTimers.delete(requestId);
  }
}

function registerAutoSimTimer(requestId: string, timer: NodeJS.Timeout): void {
  clearAutoSimTimer(requestId);
  activeAutoSimTimers.set(requestId, timer);
}

function scheduleWaveTimer(
  requestId: string,
  waveNumber: number,
  delayMs: number,
  waveKey: string
): void {
  clearWaveTimer(requestId);

  const clampedDelay = Math.max(0, delayMs);
  const timer = setTimeout(async () => {
    const current = activeWaveTimers.get(requestId);
    if (current?.timer === timer) {
      activeWaveTimers.delete(requestId);
    }
    try {
      await triggerWave(requestId, waveNumber);
    } catch (err: any) {
      console.error(`[WaveService] Scheduled wave ${waveKey} error:`, err?.message || err);
    }
  }, clampedDelay);

  activeWaveTimers.set(requestId, { timer, waveKey });
}

/**
 * Cancel any pending wave escalation, expiry, or demo auto-simulation timers for a request.
 */
export function cancelRequestTimers(requestId: string): void {
  clearWaveTimer(requestId);
  clearExpiryTimer(requestId);
  clearAutoSimTimer(requestId);
}

/**
 * Return sorted deterministic job keys currently registered in memory.
 */
export function getScheduledJobKeys(): { waveKeys: string[]; expiryKeys: string[] } {
  return {
    waveKeys: Array.from(activeWaveTimers.values())
      .map((entry) => entry.waveKey)
      .sort(),
    expiryKeys: Array.from(activeExpiryTimers.keys())
      .map((id) => `expiry:${id}`)
      .sort()
  };
}

/**
 * Clear all in-memory timers and stop the backup cron task (for clean tests and shutdown).
 */
export function resetWaveSchedulerForTests(): void {
  for (const requestId of Array.from(activeWaveTimers.keys())) {
    clearWaveTimer(requestId);
  }
  for (const requestId of Array.from(activeExpiryTimers.keys())) {
    clearExpiryTimer(requestId);
  }
  for (const requestId of Array.from(activeAutoSimTimers.keys())) {
    clearAutoSimTimer(requestId);
  }
  inFlightWaveTriggers.clear();
  stopSchedulerCron();
}

async function expireRequestAtomically(
  requestId: string,
  now: Date,
  requireExpiredTime: boolean
): Promise<boolean> {
  const filter: Record<string, any> = {
    _id: requestId,
    state: { $in: ACTIVE_REQUEST_STATES },
    $expr: { $lt: ['$unitsConfirmed', '$unitsNeeded'] }
  };

  if (requireExpiredTime) {
    filter.expiresAt = { $lte: now };
  }

  const expiredReq = await RequestModel.findOneAndUpdate(
    filter,
    {
      $set: { state: 'EXPIRED' },
      $unset: { nextWaveAt: 1, scheduledWaveKey: 1, scheduledExpiryKey: 1 },
      $inc: { version: 1 }
    },
    { new: true }
  );

  if (!expiredReq) {
    return false;
  }

  cancelRequestTimers(requestId);

  await appendAuditEvent({
    requestId: expiredReq._id,
    actor: 'SYSTEM_WAVE_SCHEDULER',
    type: 'REQUEST_EXPIRED',
    payload: { state: 'EXPIRED', expiredAt: now },
    ...(expiredReq.isDemo
      ? {
          isDemo: true,
          demoScenarioId: expiredReq.demoScenarioId,
          demoExpiresAt: expiredReq.demoExpiresAt,
          chainScope: expiredReq.demoScenarioId ? `demo:${expiredReq.demoScenarioId}` : undefined
        }
      : {})
  });

  sseManager.broadcastToRequest(requestId, {
    type: 'REQUEST_EXPIRED',
    payload: { state: 'EXPIRED' }
  });

  console.log(`[WaveService] Request ${requestId} marked as EXPIRED.`);
  return true;
}

/**
 * Execute a specific Wave for an emergency blood request using an atomic MongoDB claim
 * to prevent duplicate wave execution across restarts or split API/worker processes.
 */
export async function triggerWave(requestId: string, waveNumber: number): Promise<void> {
  const currentWaveConfig = WAVE_SCHEDULE.find((w) => w.waveNumber === waveNumber);
  if (!currentWaveConfig) {
    console.error(`[WaveService] Invalid wave number ${waveNumber} for request ${requestId}`);
    return;
  }

  if (inFlightWaveTriggers.has(requestId)) {
    return;
  }
  inFlightWaveTriggers.add(requestId);

  try {
    const now = new Date();

    // 1. Lightweight pre-check to compute nextWaveAt and short-circuit terminal/duplicate calls
    const existing = await RequestModel.findById(requestId).select(
      'urgency state unitsConfirmed unitsNeeded currentWave expiresAt isDemo demoScenarioId demoExpiresAt'
    );
    if (!existing) {
      console.warn(`[WaveService] Request ${requestId} not found. Aborting wave.`);
      cancelRequestTimers(requestId);
      return;
    }

    if (
      existing.unitsConfirmed >= existing.unitsNeeded ||
      TERMINAL_STATES.includes(existing.state) ||
      existing.expiresAt <= now
    ) {
      console.log(
        `[WaveService] Request ${requestId} is completed/terminal/expired (${existing.state}). Stopping waves.`
      );
      cancelRequestTimers(requestId);
      return;
    }

    if (existing.currentWave >= waveNumber) {
      return;
    }

    // 2. Compute nextWaveAt BEFORE atomically claiming wave and before scheduling setTimeout
    const nextWaveConfig = WAVE_SCHEDULE.find((w) => w.waveNumber === waveNumber + 1);
    const delayMs = nextWaveConfig
      ? getWaveDelayMs(waveNumber, existing.urgency, existing.isDemo === true, env.demoWaveSeconds)
      : 0;
    const nextWaveAt = nextWaveConfig ? new Date(now.getTime() + delayMs) : undefined;

    // 3. Atomically claim wave (prevents duplicate wave execution)
    const updateDoc: Record<string, any> = {
      $set: {
        currentWave: waveNumber,
        radiusKm: currentWaveConfig.radiusKm,
        lastWaveDispatchedAt: now,
        scheduledWaveKey: `wave:${requestId}:${waveNumber}`,
        scheduledExpiryKey: `expiry:${requestId}`,
        state: 'MATCHING',
        ...(nextWaveAt ? { nextWaveAt } : {})
      },
      $inc: { version: 1 }
    };
    if (!nextWaveAt) {
      updateDoc.$unset = { nextWaveAt: 1 };
    }

    const request = await RequestModel.findOneAndUpdate(
      {
        _id: requestId,
        currentWave: { $lt: waveNumber },
        state: { $in: ACTIVE_REQUEST_STATES },
        expiresAt: { $gt: now }
      },
      updateDoc,
      { new: true }
    );

    if (!request) {
      return;
    }

    if (request.unitsConfirmed >= request.unitsNeeded) {
      cancelRequestTimers(requestId);
      return;
    }

    console.log(`[WaveService] Executing Wave ${waveNumber} for Request ${requestId}`);

    // 4. Query eligible candidates within current wave radius
    const candidates = await findEligibleCandidates({
      hospitalLocation: request.hospital.location,
      compatibleGroups: request.compatibleGroups,
      radiusKm: currentWaveConfig.radiusKm,
      requestId: request._id,
      seededOnly: request.isDemo === true,
      excludeUserId: request.requesterId
    });

    console.log(
      `[WaveService] Found ${candidates.length} eligible candidates in radius ${currentWaveConfig.radiusKm} km`
    );

    let selectedDonorsCount = 0;
    let rankedSnapshots: DemoRankedCandidateSnapshot[] = [];
    const notifiedDemoDonors: DemoNotifiedDonorEntry[] = [];
    const sentNotificationsSnapshot: Array<Record<string, any>> = [];

    if (candidates.length > 0) {
      const candidateById = new Map(
        candidates.map((c) => [(c.donor._id as any).toString(), c])
      );

      // 5. Rank candidates using 5-factor scoring engine
      const rankingInputs: DonorRankingInput[] = candidates.map((c) => ({
        donorId: (c.donor._id as any).toString(),
        distanceKm: c.distanceKm,
        radiusKm: currentWaveConfig.radiusKm,
        donorBloodGroup: c.donor.bloodGroup,
        patientBloodGroup: request.patient.bloodGroup,
        stats: c.donor.stats,
        lastActiveAt: c.donor.lastDonationAt
      }));

      const ranked = rankCandidates(rankingInputs);

      rankedSnapshots = ranked.map((r) => {
        const match = candidateById.get(r.donorId);
        const donorAny: any = match?.donor;
        const firstName = donorAny?.user?.name
          ? String(donorAny.user.name).split(' ')[0]
          : 'Donor';
        return {
          donorId: r.donorId,
          firstName,
          donorFirstName: firstName,
          bloodGroup: donorAny?.bloodGroup,
          distanceKm: match?.distanceKm ?? 0,
          score: r.score,
          wave: waveNumber,
          coordinates: donorAny?.location?.coordinates,
          breakdown: r.breakdown
        };
      });

      if (request.isDemo === true) {
        recordDemoWaveRanking(request._id.toString(), rankedSnapshots);
      }

      // 6. Batch size with over-notification multiplier (3x - 5x)
      const unitsRemaining = Math.max(1, request.unitsNeeded - request.unitsConfirmed);
      const targetBatchSize = Math.min(
        currentWaveConfig.maxDonorsToNotify,
        unitsRemaining * OVER_NOTIFICATION_MULTIPLIER
      );

      const selectedDonors = ranked.slice(0, targetBatchSize);
      selectedDonorsCount = selectedDonors.length;
      const appBaseUrl = env.appBaseUrl.replace(/\/$/, '');

      // 7. Record notification and dispatch via MockProvider (for demo) or per-donor router
      for (const donorScore of selectedDonors) {
        const candidateMatch = candidateById.get(donorScore.donorId);
        if (!candidateMatch) continue;

        let notifId: any = null;
        try {
          const notif = await NotificationModel.create({
            requestId: request._id,
            donorId: candidateMatch.donor._id,
            wave: waveNumber,
            channel: 'whatsapp',
            status: 'QUEUED',
            ...(request.isDemo
              ? {
                  isDemo: true,
                  demoScenarioId: request.demoScenarioId,
                  demoExpiresAt: request.demoExpiresAt
                }
              : {})
          });
          notifId = notif._id;

          const populatedDonor = await Donor.findById(candidateMatch.donor._id).populate('userId');
          const targetDonor = populatedDonor || candidateMatch.donor;
          const donorUser: any = populatedDonor?.userId;
          const donorPhone = donorUser?.phone;

          if (donorPhone) {
            const alertPayload = {
              toPhone: donorPhone,
              donorName: donorUser?.name,
              bloodGroup: request.patient.bloodGroup,
              hospitalName: request.hospital.name,
              distanceKm: candidateMatch.distanceKm,
              requestCode: request.code,
              requestLink: `${appBaseUrl}/respond/${request.code}?t=${signRespondToken({ requestId: request._id.toString(), donorId: candidateMatch.donor._id.toString() })}`,
              urgency: request.urgency
            };

            const result =
              request.isDemo === true
                ? await getMockNotificationProvider().sendBloodRequestAlert(alertPayload)
                : await sendAlertToDonor(targetDonor, alertPayload);

            // Real (non-demo, non-seeded) donors who gave an email also get the alert by email,
            // which is the one channel that works for real on a zero-cost deployment.
            const donorEmail = (donorUser as { email?: string } | undefined)?.email;
            const emailResult =
              request.isDemo !== true && targetDonor.isSeeded !== true && donorEmail
                ? await emailDonorAlert({
                    to: donorEmail,
                    donorName: donorUser?.name,
                    bloodGroup: request.patient.bloodGroup,
                    hospitalName: request.hospital.name,
                    distanceKm: candidateMatch.distanceKm,
                    requestCode: request.code,
                    requestLink: alertPayload.requestLink,
                    urgency: request.urgency
                  })
                : null;

            if (emailResult?.success) {
              notif.status = 'SENT';
              notif.channel = 'email';
              notif.sentAt = new Date();
              if (emailResult.providerMessageId) {
                notif.providerMessageId = emailResult.providerMessageId;
              }
            } else if (result.success) {
              notif.status = 'SENT';
              notif.sentAt = new Date();
              if (result.providerMessageId) {
                notif.providerMessageId = result.providerMessageId;
              }
            } else {
              notif.status = 'FAILED';
              const routed = 'routedProvider' in result ? result.routedProvider : result.provider;
              console.warn(
                `[WaveService] Notification skipped/failed for donor ${donorScore.donorId} (${routed}): ${result.error}`
              );
            }
            await notif.save();
          } else {
            notif.status = 'FAILED';
            await notif.save();
          }

          if (request.isDemo === true && donorUser?._id) {
            notifiedDemoDonors.push({
              donor: targetDonor,
              donorUser: {
                _id: donorUser._id,
                name: donorUser.name,
                phone: donorUser.phone
              },
              notificationId: notif._id
            });
          }

          const firstName = donorUser?.name ? String(donorUser.name).split(' ')[0] : 'Donor';
          sentNotificationsSnapshot.push({
            id: String(notif._id),
            donorId: String(candidateMatch.donor._id),
            donorFirstName: firstName,
            firstName,
            bloodGroup: targetDonor.bloodGroup,
            distanceKm: candidateMatch.distanceKm,
            coordinates: targetDonor.location?.coordinates,
            wave: waveNumber,
            status: notif.status,
            response: notif.response,
            phoneMasked: donorPhone ? maskPhone(donorPhone) : undefined,
            createdAt: notif.createdAt
          });
        } catch (err: any) {
          if (notifId) {
            await NotificationModel.findByIdAndUpdate(notifId, { status: 'FAILED' }).catch(() => {});
          }
          console.warn(`[WaveService] Skipping donor notification ${donorScore.donorId}:`, err.message);
        }
      }
    }

    // 8. Broadcast wave & notification updates via SSE
    const waveStartedEvent = {
      type: 'wave.started',
      legacyType: 'WAVE_ADVANCED',
      payload: {
        wave: waveNumber,
        radiusKm: currentWaveConfig.radiusKm,
        candidateCount: candidates.length,
        donorsNotifiedInWave: selectedDonorsCount,
        totalUnitsConfirmed: request.unitsConfirmed,
        unitsNeeded: request.unitsNeeded,
        rankedCandidates: rankedSnapshots.slice(0, 8)
      }
    };
    sseManager.broadcastToRequest(request._id.toString(), waveStartedEvent);

    if (sentNotificationsSnapshot.length > 0) {
      sseManager.broadcastToRequest(request._id.toString(), {
        type: 'notification.sent',
        payload: {
          wave: waveNumber,
          notifications: sentNotificationsSnapshot
        }
      });
    }

    // 9. Hash-chained audit event
    await appendAuditEvent({
      requestId: request._id,
      actor: 'SYSTEM_WAVE_SCHEDULER',
      type: 'WAVE_DISPATCHED',
      payload: {
        waveNumber,
        radiusKm: currentWaveConfig.radiusKm,
        notifiedCount: selectedDonorsCount
      },
      ...(request.isDemo
        ? {
            isDemo: true,
            demoScenarioId: request.demoScenarioId,
            demoExpiresAt: request.demoExpiresAt,
            chainScope: request.demoScenarioId ? `demo:${request.demoScenarioId}` : undefined
          }
        : {})
    });

    // 10. Scripted demo simulation ONLY for isolated demo scenarios (never real requests)
    if (request.isDemo === true && notifiedDemoDonors.length > 0) {
      runDemoScenarioWaveBehavior(request, waveNumber, notifiedDemoDonors, registerAutoSimTimer);
    }

    // 11. Schedule next wave if next wave exists and request is still active
    if (nextWaveConfig && nextWaveAt) {
      const latest = await RequestModel.findById(requestId).select('state unitsConfirmed unitsNeeded');
      if (
        !latest ||
        TERMINAL_STATES.includes(latest.state) ||
        latest.unitsConfirmed >= latest.unitsNeeded
      ) {
        cancelRequestTimers(requestId);
        return;
      }

      const waveKey = `wave:${requestId}:${waveNumber + 1}`;
      const remainingDelayMs = Math.max(0, nextWaveAt.getTime() - Date.now());
      console.log(
        `[WaveService] Scheduling Wave ${waveNumber + 1} (${waveKey}) in ${remainingDelayMs / 1000}s for Request ${requestId}`
      );
      scheduleWaveTimer(requestId, waveNumber + 1, remainingDelayMs, waveKey);
    }
  } finally {
    inFlightWaveTriggers.delete(requestId);
  }
}

/**
 * Schedule expiry transition for a request (clears any previous expiry timer first).
 */
export function scheduleRequestExpiry(requestId: string, expiresAt: Date): void {
  clearExpiryTimer(requestId);

  const delayMs = Math.max(0, expiresAt.getTime() - Date.now());
  const timer = setTimeout(async () => {
    if (activeExpiryTimers.get(requestId) === timer) {
      activeExpiryTimers.delete(requestId);
    }
    try {
      await expireRequestAtomically(requestId, new Date(), false);
    } catch (err: any) {
      console.error(`[WaveService] Expiry sweep error for ${requestId}:`, err.message);
    }
  }, delayMs);

  activeExpiryTimers.set(requestId, timer);
}

/**
 * Reconcile overdue expirations and active requests on startup or periodic cron sweeps.
 * Never re-dispatches an already-completed wave; schedules the remaining delay for the next wave.
 */
export async function reconcileActiveRequests(): Promise<{
  expiredCount: number;
  resumedCount: number;
  scheduledWaveKeys: string[];
}> {
  if (activeReconcilePromise) {
    return activeReconcilePromise;
  }

  activeReconcilePromise = (async () => {
    let expiredCount = 0;
    let resumedCount = 0;
    const scheduledWaveKeys: string[] = [];

    try {
      const now = new Date();

      // Step A: Catch overdue requests whose expiresAt <= now
      const overdueRequests = await RequestModel.find({
        state: { $in: ACTIVE_REQUEST_STATES },
        expiresAt: { $lte: now }
      }).select('_id');

      for (const req of overdueRequests) {
        const id = req._id.toString();
        try {
          const didExpire = await expireRequestAtomically(id, now, true);
          if (didExpire) {
            expiredCount++;
          }
        } catch (err: any) {
          console.error(`[WaveService] Failed to expire overdue request ${id}:`, err?.message || err);
        }
      }

      // Step B: Resume active non-expired requests without re-triggering currentWave
      const activeRequests = await RequestModel.find({
        state: { $in: ACTIVE_REQUEST_STATES },
        expiresAt: { $gt: now }
      }).select('_id currentWave nextWaveAt expiresAt unitsConfirmed unitsNeeded');

      for (const req of activeRequests) {
        const id = req._id.toString();

        if (req.unitsConfirmed >= req.unitsNeeded) {
          cancelRequestTimers(id);
          continue;
        }

        if (!activeExpiryTimers.has(id)) {
          scheduleRequestExpiry(id, req.expiresAt);
        }

        const currentWave = req.currentWave || 0;

        if (currentWave === 0) {
          const wave1Key = `wave:${id}:1`;
          if (!inFlightWaveTriggers.has(id) && activeWaveTimers.get(id)?.waveKey !== wave1Key) {
            if (req.nextWaveAt && req.nextWaveAt.getTime() > Date.now()) {
              scheduleWaveTimer(id, 1, req.nextWaveAt.getTime() - Date.now(), wave1Key);
              scheduledWaveKeys.push(wave1Key);
            } else {
              await triggerWave(id, 1).catch((err) => {
                console.error(`[WaveService] Error triggering Wave 1 during reconcile for ${id}:`, err);
              });
              const scheduledEntry = activeWaveTimers.get(id);
              if (scheduledEntry) {
                scheduledWaveKeys.push(scheduledEntry.waveKey);
              }
            }
          } else {
            const existingKey = activeWaveTimers.get(id)?.waveKey;
            if (existingKey) scheduledWaveKeys.push(existingKey);
          }
          resumedCount++;
        } else if (currentWave < 4) {
          const nextWave = currentWave + 1;
          const waveKey = `wave:${id}:${nextWave}`;
          const remainingMs = req.nextWaveAt ? Math.max(0, req.nextWaveAt.getTime() - Date.now()) : 0;

          if (activeWaveTimers.get(id)?.waveKey !== waveKey) {
            scheduleWaveTimer(id, nextWave, remainingMs, waveKey);
          }
          scheduledWaveKeys.push(waveKey);
          resumedCount++;
        } else {
          // Wave 4 already dispatched; only expiry timer is maintained until expiresAt
          resumedCount++;
        }
      }
    } catch (err: any) {
      console.warn('[WaveService] Could not reconcile active requests:', err.message);
    }

    return { expiredCount, resumedCount, scheduledWaveKeys };
  })();

  try {
    return await activeReconcilePromise;
  } finally {
    activeReconcilePromise = null;
  }
}

export const resumeActiveRequests = reconcileActiveRequests;

/**
 * Start backup node-cron sweep to catch missed expirations or overdue nextWaveAt waves.
 */
export function startSchedulerCron(scheduleExpr = '*/30 * * * * *'): void {
  stopSchedulerCron();
  schedulerCronTask = cron.schedule(scheduleExpr, () => {
    reconcileActiveRequests().catch((err) => {
      console.error('[WaveService] Cron reconciliation error:', err);
    });
  });
}

/**
 * Stop backup node-cron sweep.
 */
export function stopSchedulerCron(): void {
  if (schedulerCronTask) {
    schedulerCronTask.stop();
    schedulerCronTask = null;
  }
}
