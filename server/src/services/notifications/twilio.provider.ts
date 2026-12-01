/**
 * Twilio WhatsApp Sandbox OTP Provider
 *
 * Official Twilio WhatsApp Sandbox Rules (verified against Twilio Docs):
 * 1. Sandbox Number & Opt-In: The shared Twilio Sandbox number is +1 415 523 8886
 *    (whatsapp:+14155238886). Every recipient must send `join <sandbox-keyword>`
 *    to that number first before receiving any outbound message.
 * 2. 24-Hour Customer Service Window: Sending `join <sandbox-keyword>` or any inbound
 *    WhatsApp message opens a 24-hour customer service window. Free-form message
 *    bodies (`Body`) are allowed within 24 hours; outside 24 hours, free-form
 *    messages fail with Twilio Error 63016. Outside the window you must either use a
 *    pre-approved template via Twilio Content API (`ContentSid` + `ContentVariables`)
 *    or have the recipient send an inbound message to re-engage.
 * 3. 72-Hour Sandbox Session Expiry: A Twilio WhatsApp Sandbox session expires after
 *    72 hours (3 days), after which the user must re-send `join <sandbox-keyword>`.
 *    Messaging a non-joined or expired recipient fails with Twilio Error 63015.
 * 4. Sandbox Rate Limit: The shared Twilio WhatsApp Sandbox number is limited to
 *    1 outbound message every 3 seconds.
 */
import { env } from '../../config/env.js';
import { OtpDeliveryError, OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

export interface TwilioOtpProviderConfig {
  accountSid?: string;
  authToken?: string;
  fromNumber?: string;
  sandboxJoinCode?: string;
  contentSid?: string;
}

export function formatTwilioSandboxDisplay(fromNumber: string): string {
  const stripped = fromNumber.replace(/^whatsapp:/i, '').trim();
  if (stripped === '+14155238886') {
    return '+1 415 523 8886';
  }
  return stripped || '+1 415 523 8886';
}

export class TwilioOtpProvider implements OtpSender {
  public readonly name = 'twilio_whatsapp';

  private readonly accountSidOverride?: string;
  private readonly authTokenOverride?: string;
  private readonly fromNumberOverride?: string;
  private readonly sandboxJoinCodeOverride?: string;
  private readonly contentSidOverride?: string;

  constructor(config?: TwilioOtpProviderConfig) {
    this.accountSidOverride = config?.accountSid;
    this.authTokenOverride = config?.authToken;
    this.fromNumberOverride = config?.fromNumber;
    this.sandboxJoinCodeOverride = config?.sandboxJoinCode;
    this.contentSidOverride = config?.contentSid;
  }

  async send(phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult> {
    const accountSid = this.accountSidOverride ?? env.twilioAccountSid;
    const authToken = this.authTokenOverride ?? env.twilioAuthToken;
    const rawFrom = this.fromNumberOverride ?? env.twilioWhatsappFrom;
    const sandboxJoinCode = this.sandboxJoinCodeOverride ?? env.twilioSandboxJoinCode;
    const contentSid = this.contentSidOverride ?? env.twilioOtpContentSid;

    if (!accountSid || !authToken) {
      throw new OtpDeliveryError(
        'PROVIDER_UNCONFIGURED',
        'Twilio WhatsApp credentials (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN) are not configured',
        503
      );
    }

    const from = rawFrom.startsWith('whatsapp:') ? rawFrom : `whatsapp:${rawFrom}`;
    const to = phoneE164.startsWith('whatsapp:') ? phoneE164 : `whatsapp:${phoneE164}`;
    const sandboxDisplay = formatTwilioSandboxDisplay(from);
    const joinCodeHint = sandboxJoinCode || '<sandbox-keyword>';

    const params = new URLSearchParams();
    params.set('From', from);
    params.set('To', to);

    if (contentSid) {
      params.set('ContentSid', contentSid);
      params.set('ContentVariables', JSON.stringify({ '1': code }));
    } else {
      const expiryMinutes = Math.max(1, Math.round(env.otpTtlSeconds / 60));
      const purposeLabel = ctx.purpose === 'register' ? 'registration' : 'sign-in';
      params.set(
        'Body',
        `Your RaktSetu ${purposeLabel} OTP is ${code}. Valid for ${expiryMinutes} minutes. Do not share this code.`
      );
    }

    const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');

    let response: Response;
    try {
      response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: params.toString()
        }
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Network error calling Twilio API';
      throw new OtpDeliveryError('DELIVERY_FAILED', message, 502);
    }

    let data: { sid?: string; code?: number; message?: string } = {};
    try {
      data = (await response.json()) as { sid?: string; code?: number; message?: string };
    } catch {
      // Ignore non-JSON error bodies and rely on HTTP status fallback below
    }

    if (!response.ok) {
      const twilioCode = Number(data?.code);

      if (twilioCode === 63015) {
        throw new OtpDeliveryError(
          'SANDBOX_NOT_JOINED',
          `Send join ${joinCodeHint} to ${sandboxDisplay} first`,
          400
        );
      }

      if (twilioCode === 63016 && !contentSid) {
        throw new OtpDeliveryError(
          'SESSION_EXPIRED',
          `WhatsApp session window expired. Send join ${joinCodeHint} to ${sandboxDisplay} first`,
          400
        );
      }

      throw new OtpDeliveryError(
        'DELIVERY_FAILED',
        data?.message || `Twilio WhatsApp delivery failed with status ${response.status}`,
        502
      );
    }

    return { providerMessageId: data?.sid };
  }
}
