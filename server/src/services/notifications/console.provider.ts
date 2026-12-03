import { OtpSendContext, OtpSendResult, OtpSender } from './OtpSender.js';

/**
 * Console OTP provider that logs codes to the server console.
 */
export class ConsoleOtpProvider implements OtpSender {
  public readonly name = 'console';

  async send(phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult> {
    console.info(`[OTP:console] purpose=${ctx.purpose} to=${phoneE164} code=${code}`);
    return { providerMessageId: `console_${Date.now()}` };
  }
}
