import { env } from '../../config/env.js';
import { OtpDeliveryError, OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

export interface MetaCloudOtpProviderConfig {
  apiUrl?: string;
  phoneNumberId?: string;
  accessToken?: string;
  templateName?: string;
}

/**
 * Optional Meta WhatsApp Business Cloud API OTP Provider.
 * Disabled by default; selected only when OTP_PROVIDER=meta_cloud.
 * Uses pre-approved template messaging (WHATSAPP_OTP_TEMPLATE_NAME, default 'otp_verification').
 */
export class MetaCloudOtpProvider implements OtpSender {
  public readonly name = 'meta_cloud';

  private readonly apiUrlOverride?: string;
  private readonly phoneNumberIdOverride?: string;
  private readonly accessTokenOverride?: string;
  private readonly templateNameOverride?: string;

  constructor(config?: MetaCloudOtpProviderConfig) {
    this.apiUrlOverride = config?.apiUrl;
    this.phoneNumberIdOverride = config?.phoneNumberId;
    this.accessTokenOverride = config?.accessToken;
    this.templateNameOverride = config?.templateName;
  }

  async send(phoneE164: string, code: string, _ctx: OtpSendContext): Promise<OtpSendResult> {
    const apiUrl = (this.apiUrlOverride ?? env.whatsappCloudApiUrl).replace(/\/+$/, '');
    const phoneNumberId = this.phoneNumberIdOverride ?? env.whatsappPhoneNumberId;
    const accessToken = this.accessTokenOverride ?? env.whatsappAccessToken;
    const templateName = this.templateNameOverride ?? env.whatsappOtpTemplateName;

    if (!phoneNumberId || !accessToken) {
      throw new OtpDeliveryError(
        'PROVIDER_UNCONFIGURED',
        'Meta WhatsApp Cloud API credentials (WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN) are not configured',
        503
      );
    }

    const payload = {
      messaging_product: 'whatsapp',
      to: phoneE164.replace(/\D/g, ''),
      type: 'template',
      template: {
        name: templateName,
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [{ type: 'text', text: code }]
          }
        ]
      }
    };

    let response: Response;
    try {
      response = await fetch(`${apiUrl}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Network error calling Meta Cloud API';
      throw new OtpDeliveryError('DELIVERY_FAILED', message, 502);
    }

    let data: { messages?: Array<{ id?: string }>; error?: { message?: string } } = {};
    try {
      data = (await response.json()) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
    } catch {
      // Ignore non-JSON error bodies and rely on HTTP status fallback below
    }

    if (!response.ok) {
      throw new OtpDeliveryError(
        'DELIVERY_FAILED',
        data?.error?.message || `Meta WhatsApp Cloud API failed with status ${response.status}`,
        502
      );
    }

    return { providerMessageId: data?.messages?.[0]?.id };
  }
}
