export type OtpPurpose = 'login' | 'register';

export type OtpDeliveryErrorCode =
  | 'SANDBOX_NOT_JOINED'
  | 'SESSION_EXPIRED'
  | 'PROVIDER_UNCONFIGURED'
  | 'DELIVERY_FAILED';

export interface OtpSendContext {
  purpose: OtpPurpose;
  isDemoSession?: boolean;
}

export interface OtpSendResult {
  providerMessageId?: string;
}

export interface OtpSender {
  name: string;
  send(phoneE164: string, code: string, ctx: OtpSendContext): Promise<OtpSendResult>;
}

/**
 * Typed error raised by OTP delivery providers so HTTP controllers can map
 * provider failures (e.g., Twilio Sandbox 63015/63016 or missing credentials)
 * to deterministic client error codes and status codes.
 */
export class OtpDeliveryError extends Error {
  public readonly code: OtpDeliveryErrorCode;
  public readonly statusCode: number;

  constructor(code: OtpDeliveryErrorCode, message: string, statusCode = 502) {
    super(message);
    this.name = 'OtpDeliveryError';
    this.code = code;
    this.statusCode = statusCode;
    Object.setPrototypeOf(this, OtpDeliveryError.prototype);
  }
}
