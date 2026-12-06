import { env } from '../../config/env.js';
import { logger } from '../../utils/logger.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSendResult {
  providerMessageId?: string;
}

export interface EmailSender {
  name: string;
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export class EmailDeliveryError extends Error {
  constructor(message: string, public readonly statusCode = 502) {
    super(message);
    this.name = 'EmailDeliveryError';
    Object.setPrototypeOf(this, EmailDeliveryError.prototype);
  }
}

/** Prints the email to the server log. Used for local development and tests. */
export class ConsoleEmailSender implements EmailSender {
  public readonly name = 'console';
  public readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<EmailSendResult> {
    this.sent.push(message);
    if (this.sent.length > 100) this.sent.shift();
    logger.info('[email:console] message not sent externally', { to: maskEmail(message.to), subject: message.subject });
    return { providerMessageId: `console_${Date.now()}` };
  }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Log the provider's own reason (e.g. Brevo's "unrecognised IP address" or "sender not valid")
    // so a failed send can be diagnosed from the server log. Never logs the API key or recipient.
    const reason = typeof payload?.message === 'string' ? payload.message : '';
    logger.error('[email] provider rejected message', {
      host: new URL(url).host,
      status: res.status,
      code: payload?.code,
      reason: reason.slice(0, 300)
    });
    throw new EmailDeliveryError(`Email provider rejected the message (HTTP ${res.status})`, 502);
  }
  return payload;
}

/** Brevo transactional email API (free tier, single verified sender address). */
export class BrevoEmailSender implements EmailSender {
  public readonly name = 'brevo';

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const apiKey = process.env.BREVO_API_KEY?.trim();
    if (!apiKey) throw new EmailDeliveryError('BREVO_API_KEY is not configured', 503);
    const payload = await postJson(
      'https://api.brevo.com/v3/smtp/email',
      { 'api-key': apiKey },
      {
        sender: { email: env.emailFrom, name: env.emailFromName },
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text
      }
    );
    return { providerMessageId: payload?.messageId };
  }
}

/** Resend email API (requires a verified sending domain to reach arbitrary recipients). */
export class ResendEmailSender implements EmailSender {
  public readonly name = 'resend';

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) throw new EmailDeliveryError('RESEND_API_KEY is not configured', 503);
    const payload = await postJson(
      'https://api.resend.com/emails',
      { authorization: `Bearer ${apiKey}` },
      {
        from: `${env.emailFromName} <${env.emailFrom}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text
      }
    );
    return { providerMessageId: payload?.id };
  }
}

let customSender: EmailSender | null = null;
let cached: { name: string; instance: EmailSender } | null = null;

export function getEmailSender(): EmailSender {
  if (customSender) return customSender;
  const name = env.emailProvider;
  if (cached && cached.name === name) return cached.instance;
  const instance: EmailSender =
    name === 'brevo' ? new BrevoEmailSender() : name === 'resend' ? new ResendEmailSender() : new ConsoleEmailSender();
  cached = { name, instance };
  return instance;
}

export function setEmailSender(sender: EmailSender | null): void {
  customSender = sender;
  if (sender === null) cached = null;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '•••••';
  return `${local.slice(0, 1)}•••@${domain}`;
}
