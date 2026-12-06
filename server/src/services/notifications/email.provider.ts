import { logger } from '../../utils/logger.js';
import { EmailDeliveryError } from '../email/EmailSender.js';
import { getEmailSender, maskEmail } from '../email/EmailSender.js';
import { otpEmail } from '../email/templates.js';
import { env } from '../../config/env.js';
import { OtpDeliveryError, OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

/** Delivers the OTP by email. The phone number only identifies the account. */
export class EmailOtpProvider implements OtpSender {
  public readonly name = 'email';

  async send(_phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult> {
    if (!ctx.email) {
      throw new OtpDeliveryError('EMAIL_REQUIRED', 'An email address is required to receive the code', 400);
    }
    try {
      const result = await getEmailSender().send(
        otpEmail(ctx.email, code, Math.round(env.otpTtlSeconds / 60))
      );
      return { providerMessageId: result.providerMessageId };
    } catch (err: any) {
      const reason = err instanceof EmailDeliveryError ? err.reason : 'EMAIL_REJECTED';
      logger.error('[otp:email] delivery failed', { error: err?.message ?? String(err), reason });
      throw new OtpDeliveryError(
        'DELIVERY_FAILED',
        `We couldn’t email the code to ${maskEmail(ctx.email)}. Try again in a minute. (${reason})`,
        502
      );
    }
  }
}
