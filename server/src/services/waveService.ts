import { RequestModel } from '../models/Request.js';
import { NotificationModel } from '../models/Notification.js';
import { Donor } from '../models/Donor.js';
import { findEligibleCandidates } from './matching/candidateQuery.js';
import { rankCandidates, DonorRankingInput } from './matching/ranking.js';
import { WAVE_SCHEDULE, getWaveDelayMs } from '../constants/waves.js';
import { TERMINAL_STATES } from '../constants/requestStates.js';
import { OVER_NOTIFICATION_MULTIPLIER } from '../config/ranking.js';
import { env } from '../config/env.js';
import { sseManager } from './sse/sseManager.js';
import { appendAuditEvent } from './audit/hashChain.js';
import { executeSimulatedAcceptance } from '../controllers/requestController.js';
import { sendAlertToDonor } from './notifications/index.js';

// In-memory active timer registry to allow clean cancellation
const activeWaveTimers = new Map<string, NodeJS.Timeout>();
const activeExpiryTimers = new Map<string, NodeJS.Timeout>();

/**
 * Cancel any pending wave escalation or expiry timers for a request
 */
export function cancelRequestTimers(requestId: string): void {
  const waveTimer = activeWaveTimers.get(requestId);
  if (waveTimer) {
    clearTimeout(waveTimer);
    activeWaveTimers.delete(requestId);
  }

  const expiryTimer = activeExpiryTimers.get(requestId);
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    activeExpiryTimers.delete(requestId);
  }
}

/**
 * Execute a specific Wave for an emergency blood request
 */
export async function triggerWave(requestId: string, waveNumber: number): Promise<void> {
  console.log(`[WaveService] Executing Wave ${waveNumber} for Request ${requestId}`);

  // 1. Fetch fresh request document
  const request = await RequestModel.findById(requestId);
  if (!request) {
    console.warn(`[WaveService] Request ${requestId} not found. Aborting wave.`);
    cancelRequestTimers(requestId);
    return;
  }

  // 2. Stop if request is fulfilled or in a terminal state
  if (request.unitsConfirmed >= request.unitsNeeded || TERMINAL_STATES.includes(request.state)) {
    console.log(`[WaveService] Request ${requestId} is already completed/terminal (${request.state}). Stopping waves.`);
    cancelRequestTimers(requestId);
    return;
  }

  const currentWaveConfig = WAVE_SCHEDULE.find((w) => w.waveNumber === waveNumber);
  if (!currentWaveConfig) {
    console.error(`[WaveService] Invalid wave number ${waveNumber} for request ${requestId}`);
    return;
  }

  // 3. Update current wave state on request
  request.currentWave = waveNumber;
  request.radiusKm = currentWaveConfig.radiusKm;
  if (request.state === 'OPEN') {
    request.state = 'MATCHING';
  }
  await request.save();

  // 4. Query eligible candidates within current wave radius
  const candidates = await findEligibleCandidates({
    hospitalLocation: request.hospital.location,
    compatibleGroups: request.compatibleGroups,
    radiusKm: currentWaveConfig.radiusKm,
    requestId: request._id
  });

  console.log(`[WaveService] Found ${candidates.length} eligible candidates in radius ${currentWaveConfig.radiusKm} km`);

  if (candidates.length > 0) {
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

    // 6. Batch size with over-notification multiplier (3x - 5x)
    const unitsRemaining = request.unitsNeeded - request.unitsConfirmed;
    const targetBatchSize = Math.min(
      currentWaveConfig.maxDonorsToNotify,
      unitsRemaining * OVER_NOTIFICATION_MULTIPLIER
    );

    const selectedDonors = ranked.slice(0, targetBatchSize);
    const appBaseUrl = env.appBaseUrl.replace(/\/$/, '');
    const seededSelectedDonorIds: any[] = [];

    // 7. Record notification and dispatch directly via per-donor provider routing
    for (const donorScore of selectedDonors) {
      const candidateMatch = candidates.find((c) => (c.donor._id as any).toString() === donorScore.donorId);
      if (!candidateMatch) continue;

      let notifId: any = null;
      try {
        const notif = await NotificationModel.create({
          requestId: request._id,
          donorId: candidateMatch.donor._id,
          wave: waveNumber,
          channel: 'whatsapp',
          status: 'QUEUED'
        });
        notifId = notif._id;

        // Dispatch outbound notification
        const populatedDonor = await Donor.findById(candidateMatch.donor._id).populate('userId');
        const targetDonor = populatedDonor || candidateMatch.donor;
        const donorUser: any = populatedDonor?.userId;
        const donorPhone = donorUser?.phone;

        if (targetDonor.isSeeded === true) {
          seededSelectedDonorIds.push(targetDonor._id);
        }

        if (donorPhone) {
          const result = await sendAlertToDonor(targetDonor, {
            toPhone: donorPhone,
            donorName: donorUser?.name,
            bloodGroup: request.patient.bloodGroup,
            hospitalName: request.hospital.name,
            distanceKm: candidateMatch.distanceKm,
            requestCode: request.code,
            requestLink: `${appBaseUrl}/respond/${request.code}?donor=${candidateMatch.donor._id}`,
            urgency: request.urgency
          });

          if (result.success) {
            notif.status = 'SENT';
            notif.sentAt = new Date();
            if (result.providerMessageId) {
              notif.providerMessageId = result.providerMessageId;
            }
          } else {
            notif.status = 'FAILED';
            console.warn(
              `[WaveService] Notification skipped/failed for donor ${donorScore.donorId} (${result.routedProvider}): ${result.error}`
            );
          }
          await notif.save();
        } else {
          notif.status = 'FAILED';
          await notif.save();
        }
      } catch (err: any) {
        if (notifId) {
          await NotificationModel.findByIdAndUpdate(notifId, { status: 'FAILED' }).catch(() => {});
        }
        console.warn(`[WaveService] Skipping donor notification ${donorScore.donorId}:`, err.message);
      }
    }

    // 8. Broadcast wave update via SSE to requester's live dashboard
    sseManager.broadcastToRequest(request._id.toString(), {
      type: 'WAVE_ADVANCED',
      payload: {
        wave: waveNumber,
        radiusKm: currentWaveConfig.radiusKm,
        donorsNotifiedInWave: selectedDonors.length,
        totalUnitsConfirmed: request.unitsConfirmed,
        unitsNeeded: request.unitsNeeded
      }
    });

    // 9. Hash-chained audit event
    await appendAuditEvent({
      requestId: request._id,
      actor: 'SYSTEM_WAVE_SCHEDULER',
      type: 'WAVE_DISPATCHED',
      payload: {
        waveNumber,
        radiusKm: currentWaveConfig.radiusKm,
        notifiedCount: selectedDonors.length
      }
    });

    // 10. Auto-simulate donor acceptance ONLY in demo mode and ONLY for seeded/demo donors
    if (env.demoMode === true && seededSelectedDonorIds.length > 0) {
      setTimeout(async () => {
        try {
          const freshReq = await RequestModel.findById(requestId);
          if (
            freshReq &&
            freshReq.unitsConfirmed < freshReq.unitsNeeded &&
            !TERMINAL_STATES.includes(freshReq.state)
          ) {
            const hasSeededDonor = await Donor.exists({
              _id: { $in: seededSelectedDonorIds },
              isSeeded: true,
              availability: 'available'
            });
            if (!hasSeededDonor) return;

            const res = await executeSimulatedAcceptance(requestId);
            if (res?.success) {
              console.log(
                `[WaveService] Demo Auto-simulated donor response for request ${requestId}: ${res.donorFirstName} confirmed`
              );
            }
          }
        } catch (e: any) {
          console.warn('[WaveService] Simulated donor response error:', e.message);
        }
      }, 3500);
    }
  }

  // 11. Schedule next wave if next wave exists
  const nextWaveConfig = WAVE_SCHEDULE.find((w) => w.waveNumber === waveNumber + 1);
  if (nextWaveConfig) {
    const delayMs = getWaveDelayMs(
      waveNumber,
      request.urgency,
      env.demoMode,
      env.fastForwardWaveSeconds
    );

    console.log(`[WaveService] Scheduling Wave ${waveNumber + 1} in ${delayMs / 1000}s for Request ${requestId}`);

    const timer = setTimeout(async () => {
      activeWaveTimers.delete(requestId);
      await triggerWave(requestId, waveNumber + 1);
    }, delayMs);

    activeWaveTimers.set(requestId, timer);
  }
}

/**
 * Schedule expiry transition for a request
 */
export function scheduleRequestExpiry(requestId: string, expiresAt: Date): void {
  const delayMs = Math.max(0, expiresAt.getTime() - Date.now());

  const timer = setTimeout(async () => {
    activeExpiryTimers.delete(requestId);
    try {
      const request = await RequestModel.findById(requestId);
      if (request && !TERMINAL_STATES.includes(request.state) && request.unitsConfirmed < request.unitsNeeded) {
        request.state = 'EXPIRED';
        await request.save();
        cancelRequestTimers(requestId);

        sseManager.broadcastToRequest(requestId, {
          type: 'REQUEST_EXPIRED',
          payload: { state: 'EXPIRED' }
        });
        console.log(`[WaveService] Request ${requestId} marked as EXPIRED.`);
      }
    } catch (err: any) {
      console.error(`[WaveService] Expiry sweep error for ${requestId}:`, err.message);
    }
  }, delayMs);

  activeExpiryTimers.set(requestId, timer);
}

/**
 * On server startup, resume any requests that are actively matching
 */
export async function resumeActiveRequests(): Promise<void> {
  try {
    const activeRequests = await RequestModel.find({
      state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] },
      expiresAt: { $gt: new Date() }
    });

    console.log(`[WaveService] Resuming ${activeRequests.length} active emergency requests...`);
    for (const req of activeRequests) {
      const currentWave = req.currentWave || 1;
      triggerWave(req._id.toString(), currentWave).catch((e) => {
        console.error(`[WaveService] Error resuming request ${req._id}:`, e);
      });
      scheduleRequestExpiry(req._id.toString(), req.expiresAt);
    }
  } catch (err: any) {
    console.warn('[WaveService] Could not resume active requests:', err.message);
  }
}
