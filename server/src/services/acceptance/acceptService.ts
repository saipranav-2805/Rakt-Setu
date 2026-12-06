import mongoose, { Types } from 'mongoose';
import { RequestModel } from '../../models/Request.js';
import { Donor, IDonor } from '../../models/Donor.js';
import { Acceptance } from '../../models/Acceptance.js';
import { NotificationModel } from '../../models/Notification.js';
import { cancelRequestTimers } from '../waveService.js';
import { sseManager } from '../sse/sseManager.js';
import { appendAuditEvent } from '../audit/hashChain.js';
import { maskPhone } from '../../utils/phone.js';
import { User } from '../../models/User.js';
import { emailRequesterUpdate } from '../email/notify.js';

async function notifyRequesterOfAcceptance(
  request: { requesterId: Types.ObjectId; code: string; unitsNeeded: number },
  bloodGroup: string,
  unitsConfirmed: number
): Promise<void> {
  const requester = await User.findById(request.requesterId).select('email').lean().exec();
  if (!requester?.email) return;
  const filled = unitsConfirmed >= request.unitsNeeded;
  await emailRequesterUpdate({
    to: requester.email,
    requestCode: request.code,
    headline: filled ? 'All units are now covered' : 'A donor has accepted your request',
    detail: `${unitsConfirmed} of ${request.unitsNeeded} unit(s) confirmed (${bloodGroup} donor). Open the dashboard to see their contact details.`
  });
}

const scopedAuditQueues = new Map<string, Promise<unknown>>();

function enqueueScopedAudit<T>(chainScope: string, task: () => Promise<T>): Promise<T> {
  const prev = scopedAuditQueues.get(chainScope) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined
  );
  scopedAuditQueues.set(chainScope, settled);
  return next.finally(() => {
    if (scopedAuditQueues.get(chainScope) === settled) {
      scopedAuditQueues.delete(chainScope);
    }
  });
}

export interface AcceptRequestForDonorParams {
  requestIdOrCode: string;
  donor: IDonor;
  donorUser: { _id: Types.ObjectId | string; name?: string; phone?: string };
  screeningAnswers?: Record<string, any>;
}

export interface AcceptRequestResult {
  success: boolean;
  alreadyResponded?: boolean;
  status?: 'ACCEPTED' | 'WAITLISTED';
  unitsConfirmed?: number;
  requestState?: string;
  message?: string;
  error?: string;
  statusCode?: number;
}

const ACCEPTED_MESSAGE =
  'Thank you! Your donation commitment is confirmed. Hospital and contact details unlocked.';
const WAITLISTED_MESSAGE =
  'Thank you! The required units are currently covered by earlier donors. You have been placed on standby (waitlist).';

function alreadyRespondedResult(
  status: 'ACCEPTED' | 'WAITLISTED',
  unitsConfirmed?: number,
  requestState?: string
): AcceptRequestResult {
  return {
    success: true,
    alreadyResponded: true,
    status,
    unitsConfirmed,
    requestState,
    message:
      status === 'ACCEPTED'
        ? 'You have already confirmed this donation request.'
        : 'You are already recorded on standby (waitlist) for this request.'
  };
}

/**
 * Concurrency-safe donor acceptance & atomic unit accounting.
 * Atomically claims the (requestId, donorId) pair in Acceptance BEFORE incrementing
 * RequestModel.unitsConfirmed so the same donor cannot double-increment unitsConfirmed
 * across concurrent /accept requests.
 */
export async function acceptRequestForDonor(
  params: AcceptRequestForDonorParams
): Promise<AcceptRequestResult> {
  const { requestIdOrCode, donor, donorUser, screeningAnswers } = params;

  // 1. Resolve target request by ObjectId or Code
  const targetReq = mongoose.isValidObjectId(requestIdOrCode)
    ? await RequestModel.findById(requestIdOrCode)
    : await RequestModel.findOne({ code: requestIdOrCode });

  if (!targetReq) {
    return { success: false, statusCode: 404, error: 'Request not found' };
  }

  const id = targetReq._id;
  const idStr = id.toString();

  // 2. Atomically claim (requestId, donorId) in Acceptance before incrementing unitsConfirmed
  let claimResult: any;
  try {
    claimResult = await Acceptance.findOneAndUpdate(
      { requestId: id, donorId: donor._id },
      {
        $setOnInsert: {
          requestId: id,
          donorId: donor._id,
          status: 'WAITLISTED',
          acceptedAt: new Date(),
          screeningAnswers: screeningAnswers || {},
          ...(targetReq.isDemo
            ? {
                isDemo: true,
                demoScenarioId: targetReq.demoScenarioId,
                demoExpiresAt: targetReq.demoExpiresAt
              }
            : {})
        }
      },
      { upsert: true, new: true, includeResultMetadata: true }
    );
  } catch (err: any) {
    if (err?.code === 11000) {
      const existing = await Acceptance.findOne({ requestId: id, donorId: donor._id });
      const existingStatus: 'ACCEPTED' | 'WAITLISTED' =
        existing?.status === 'ACCEPTED' ? 'ACCEPTED' : 'WAITLISTED';
      return alreadyRespondedResult(existingStatus, targetReq.unitsConfirmed, targetReq.state);
    }
    throw err;
  }

  const updatedExisting = Boolean(claimResult?.lastErrorObject?.updatedExisting);
  const acceptanceDoc = claimResult?.value ?? claimResult;

  if (updatedExisting) {
    const existingStatus: 'ACCEPTED' | 'WAITLISTED' =
      acceptanceDoc?.status === 'ACCEPTED' ? 'ACCEPTED' : 'WAITLISTED';
    return alreadyRespondedResult(existingStatus, targetReq.unitsConfirmed, targetReq.state);
  }

  // 3. First response from this donor -> execute atomic conditional unit increment
  const updatedRequest = await RequestModel.findOneAndUpdate(
    {
      _id: id,
      unitsConfirmed: { $lt: targetReq.unitsNeeded },
      state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
    },
    {
      $inc: { unitsConfirmed: 1 }
    },
    { new: true }
  );

  let acceptanceStatus: 'ACCEPTED' | 'WAITLISTED';
  let finalAcceptance = acceptanceDoc;
  let finalRequestState = targetReq.state;

  if (updatedRequest) {
    acceptanceStatus = 'ACCEPTED';

    // Atomically advance request state without allowing PARTIALLY_FULFILLED to overwrite FULFILLED
    if (updatedRequest.unitsConfirmed >= updatedRequest.unitsNeeded) {
      const finalized = await RequestModel.findOneAndUpdate(
        { _id: id, state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] } },
        { $set: { state: 'FULFILLED' } },
        { new: true }
      );
      finalRequestState = finalized?.state ?? 'FULFILLED';
      cancelRequestTimers(idStr);
    } else {
      const partial = await RequestModel.findOneAndUpdate(
        {
          _id: id,
          unitsConfirmed: { $lt: updatedRequest.unitsNeeded },
          state: { $in: ['OPEN', 'MATCHING'] }
        },
        { $set: { state: 'PARTIALLY_FULFILLED' } },
        { new: true }
      );
      finalRequestState = partial?.state ?? updatedRequest.state;
    }

    finalAcceptance = await Acceptance.findOneAndUpdate(
      { _id: acceptanceDoc._id },
      {
        $set: {
          status: 'ACCEPTED',
          contactRevealedAt: new Date()
        }
      },
      { new: true }
    );
  } else {
    acceptanceStatus = 'WAITLISTED';
  }

  // 4. Update notification response status
  await NotificationModel.findOneAndUpdate(
    { requestId: id, donorId: donor._id },
    { response: 'ACCEPTED', respondedAt: new Date(), status: 'READ' }
  );

  // 5. Update donor acceptance stats
  await Donor.findByIdAndUpdate(donor._id, { $inc: { 'stats.accepted': 1 } });

  // 6. Broadcast real-time SSE update to requester
  const donorPhoneMasked = donorUser.phone ? maskPhone(donorUser.phone) : undefined;
  const acceptanceEvent = {
    type: acceptanceStatus === 'ACCEPTED' ? 'acceptance.confirmed' : 'acceptance.waitlisted',
    legacyType: acceptanceStatus === 'ACCEPTED' ? 'DONOR_ACCEPTED' : 'DONOR_WAITLISTED',
    payload: {
      acceptanceId: finalAcceptance?._id ?? acceptanceDoc._id,
      donorFirstName: (donorUser.name || 'Donor').split(' ')[0],
      bloodGroup: donor.bloodGroup,
      status: acceptanceStatus,
      unitsConfirmed: updatedRequest ? updatedRequest.unitsConfirmed : undefined,
      unitsNeeded: targetReq.unitsNeeded,
      donorPhoneMasked,
      donorPhoneRevealed:
        targetReq.isDemo && acceptanceStatus === 'ACCEPTED' ? donorUser.phone : undefined
    }
  };
  sseManager.broadcastToRequest(idStr, acceptanceEvent);

  if (updatedRequest && updatedRequest.unitsConfirmed >= updatedRequest.unitsNeeded) {
    sseManager.broadcastToRequest(idStr, {
      type: 'request.fulfilled',
      payload: {
        requestId: idStr,
        state: 'FULFILLED',
        unitsConfirmed: updatedRequest.unitsConfirmed,
        unitsNeeded: updatedRequest.unitsNeeded
      }
    });
  }

  // 7. Append hash-chained audit event (serialized per chainScope to avoid hash-chain forks)
  const chainScope =
    targetReq.isDemo && targetReq.demoScenarioId ? `demo:${targetReq.demoScenarioId}` : 'prod';
  await enqueueScopedAudit(chainScope, () =>
    appendAuditEvent({
      requestId: idStr,
      actor: donorUser._id.toString(),
      type: `DONOR_${acceptanceStatus}`,
      payload: { donorId: donor._id, status: acceptanceStatus },
      ...(targetReq.isDemo
        ? {
            isDemo: true,
            demoScenarioId: targetReq.demoScenarioId,
            demoExpiresAt: targetReq.demoExpiresAt,
            chainScope
          }
        : { chainScope })
    })
  );

  if (!targetReq.isDemo && acceptanceStatus === 'ACCEPTED') {
    void notifyRequesterOfAcceptance(targetReq, donor.bloodGroup, updatedRequest?.unitsConfirmed ?? 0);
  }

  return {
    success: true,
    alreadyResponded: false,
    status: acceptanceStatus,
    unitsConfirmed: updatedRequest?.unitsConfirmed,
    requestState: finalRequestState,
    message: acceptanceStatus === 'ACCEPTED' ? ACCEPTED_MESSAGE : WAITLISTED_MESSAGE
  };
}

/**
 * Atomically record a donor's decline for an open notification.
 */
export async function declineRequestForDonor(params: {
  donor: IDonor;
  donorUser?: { _id: Types.ObjectId | string; name?: string } | null;
  notificationId: Types.ObjectId | string;
}): Promise<{ success: boolean; alreadyResponded: boolean; requestId?: string }> {
  const { donor, donorUser, notificationId } = params;

  const updatedNotif = await NotificationModel.findOneAndUpdate(
    { _id: notificationId, donorId: donor._id, response: null },
    { $set: { response: 'DECLINED', respondedAt: new Date(), status: 'READ' } },
    { new: true }
  );

  if (!updatedNotif) {
    return { success: false, alreadyResponded: true };
  }

  await Donor.findByIdAndUpdate(donor._id, { $inc: { 'stats.declined': 1 } });

  const targetReq = await RequestModel.findById(updatedNotif.requestId).select(
    'isDemo demoScenarioId demoExpiresAt'
  );
  const isDemo = Boolean(targetReq?.isDemo || updatedNotif.isDemo);
  const demoScenarioId = targetReq?.demoScenarioId || updatedNotif.demoScenarioId;
  const demoExpiresAt = targetReq?.demoExpiresAt || updatedNotif.demoExpiresAt;
  const chainScope = isDemo && demoScenarioId ? `demo:${demoScenarioId}` : 'prod';

  await enqueueScopedAudit(chainScope, () =>
    appendAuditEvent({
      requestId: updatedNotif.requestId.toString(),
      actor: donorUser?._id ? donorUser._id.toString() : donor.userId.toString(),
      type: 'DONOR_DECLINED',
      payload: { donorId: donor._id, notificationId: updatedNotif._id },
      ...(isDemo
        ? {
            isDemo: true,
            demoScenarioId,
            demoExpiresAt,
            chainScope
          }
        : { chainScope })
    })
  );

  return {
    success: true,
    alreadyResponded: false,
    requestId: updatedNotif.requestId.toString()
  };
}
