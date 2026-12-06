import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';
import { getEmailSender } from './EmailSender.js';
import {
  DonorAlertEmailInput,
  donorAlertEmail,
  requesterUpdateEmail
} from './templates.js';

/**
 * Best-effort email helpers. A failed email never breaks matching or acceptance;
 * the result tells the caller whether it went out so the notification row can say so.
 */
export async function emailDonorAlert(
  input: DonorAlertEmailInput
): Promise<{ success: boolean; provider: string; providerMessageId?: string; error?: string }> {
  const sender = getEmailSender();
  try {
    const result = await sender.send(donorAlertEmail(input));
    return { success: true, provider: sender.name, providerMessageId: result.providerMessageId };
  } catch (err: any) {
    logger.warn('[email] donor alert failed', { err: err?.message });
    return { success: false, provider: sender.name, error: err?.message || 'EMAIL_FAILED' };
  }
}

export async function emailRequesterUpdate(params: {
  to: string;
  requestCode: string;
  headline: string;
  detail: string;
}): Promise<void> {
  const sender = getEmailSender();
  try {
    await sender.send(
      requesterUpdateEmail({
        ...params,
        trackLink: `${env.appBaseUrl.replace(/\/$/, '')}/r/${params.requestCode}`
      })
    );
  } catch (err: any) {
    logger.warn('[email] requester update failed', { err: err?.message });
  }
}
