import { env } from '../../config/env.js';
import { INotificationProvider, NotificationResult, SendNotificationOptions } from './NotificationProvider.js';

export interface TwilioProviderConfig {
  accountSid?: string;
  authToken?: string;
  fromNumber?: string;
}

/**
 * Twilio WhatsApp Sandbox Provider (Blueprint Section 16)
 * Allows testing full WhatsApp messaging without Meta business verification
 */
export class TwilioProvider implements INotificationProvider {
  public readonly name = 'twilio_whatsapp';

  private readonly accountSidOverride?: string;
  private readonly authTokenOverride?: string;
  private readonly fromNumberOverride?: string;

  constructor(config?: TwilioProviderConfig) {
    this.accountSidOverride = config?.accountSid;
    this.authTokenOverride = config?.authToken;
    this.fromNumberOverride = config?.fromNumber;
  }

  private get accountSid(): string {
    return this.accountSidOverride ?? env.twilioAccountSid;
  }

  private get authToken(): string {
    return this.authTokenOverride ?? env.twilioAuthToken;
  }

  private get fromNumber(): string {
    const raw = (this.fromNumberOverride ?? env.twilioWhatsappFrom).trim();
    return raw.startsWith('whatsapp:') ? raw : `whatsapp:${raw}`;
  }

  async sendBloodRequestAlert(options: SendNotificationOptions): Promise<NotificationResult> {
    const body = `Urgent: ${options.bloodGroup} blood needed at ${options.hospitalName}, ~${options.distanceKm} km from you. Can you help? Reply YES or NO, or open: ${options.requestLink}`;
    return this.sendTwilioMessage(options.toPhone, body);
  }

  async sendWaitlistAlert(toPhone: string, requestCode: string): Promise<NotificationResult> {
    const body = `Thank you for responding! The required units for request #${requestCode} are currently covered. You have been placed on standby. We will alert you immediately if needed.`;
    return this.sendTwilioMessage(toPhone, body);
  }

  async sendPromotionAlert(toPhone: string, requestCode: string, hospitalName: string): Promise<NotificationResult> {
    const body = `Urgent Update: A unit is now needed for request #${requestCode} at ${hospitalName}. Please open your request dashboard to proceed.`;
    return this.sendTwilioMessage(toPhone, body);
  }

  private async sendTwilioMessage(toPhone: string, body: string): Promise<NotificationResult> {
    const accountSid = this.accountSid;
    const authToken = this.authToken;
    const fromNumber = this.fromNumber;

    if (!accountSid || !authToken) {
      return { success: false, provider: 'twilio_whatsapp', error: 'Twilio credentials not configured' };
    }

    try {
      const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
      const params = new URLSearchParams({
        From: fromNumber,
        To: toPhone.startsWith('whatsapp:') ? toPhone : `whatsapp:${toPhone}`,
        Body: body
      });

      const response = await fetch(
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

      let data: { sid?: string; message?: string } = {};
      try {
        data = (await response.json()) as { sid?: string; message?: string };
      } catch {
        // Ignore non-JSON error body
      }

      if (!response.ok) {
        return {
          success: false,
          provider: 'twilio_whatsapp',
          error: data.message || `Twilio send failed with status ${response.status}`
        };
      }

      return {
        success: true,
        provider: 'twilio_whatsapp',
        providerMessageId: data.sid
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Twilio send failed';
      return { success: false, provider: 'twilio_whatsapp', error: message };
    }
  }
}
