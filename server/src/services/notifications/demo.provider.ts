import { env } from '../../config/env.js';
import { OtpDeliveryError, OtpPurpose, OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

export interface RecordedDemoOtp {
  phoneE164: string;
  code: string;
  purpose: OtpPurpose;
  sentAt: Date;
}

/**
 * Zero-external-call OTP provider strictly for isolated demo sessions.
 * Never dispatches externally and refuses non-demo requests.
 */
export class DemoOtpProvider implements OtpSender {
  public readonly name = 'demo';
  public readonly recorded: RecordedDemoOtp[] = [];

  async send(phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult> {
    const isDemoSession =
      ctx.isDemoSession === true || (ctx.isDemoSession !== false && env.demoMode);

    if (!isDemoSession) {
      throw new OtpDeliveryError(
        'PROVIDER_UNCONFIGURED',
        'DemoOtpProvider is only permitted for active demo sessions',
        503
      );
    }

    if (this.recorded.length >= 100) {
      this.recorded.shift();
    }
    this.recorded.push({
      phoneE164,
      code,
      purpose: ctx.purpose,
      sentAt: new Date()
    });

    return { providerMessageId: 'demo_noop' };
  }

  clear(): void {
    this.recorded.length = 0;
  }
}
