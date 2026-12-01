import { OtpDeliveryError, OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

/**
 * Development & test OTP provider that logs codes to the server console.
 * Refuses to instantiate or send when NODE_ENV === 'production'.
 */
export class ConsoleOtpProvider implements OtpSender {
  public readonly name = 'console';

  constructor() {
    this.assertNotProduction();
  }

  private assertNotProduction(): void {
    if (process.env.NODE_ENV === 'production') {
      throw new OtpDeliveryError(
        'PROVIDER_UNCONFIGURED',
        'ConsoleOtpProvider is forbidden when NODE_ENV=production',
        503
      );
    }
  }

  async send(phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult> {
    this.assertNotProduction();
    console.info(`[OTP:console] purpose=${ctx.purpose} to=${phoneE164} code=${code}`);
    return { providerMessageId: `console_${Date.now()}` };
  }
}
