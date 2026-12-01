import { env, OtpProviderName } from '../../config/env.js';
import { INotificationProvider } from './NotificationProvider.js';
import { MockProvider } from './MockProvider.js';
import { TwilioProvider } from './TwilioProvider.js';
import { WhatsAppCloudProvider } from './WhatsAppCloudProvider.js';
import { SmsProvider } from './SmsProvider.js';
import { OtpSender } from './OtpSender.js';
import { TwilioOtpProvider, formatTwilioSandboxDisplay } from './twilio.provider.js';
import { MetaCloudOtpProvider } from './metaCloud.provider.js';
import { ConsoleOtpProvider } from './console.provider.js';
import { DemoOtpProvider } from './demo.provider.js';

export { OtpSender, OtpDeliveryError } from './OtpSender.js';
export type { OtpDeliveryErrorCode, OtpPurpose, OtpSendContext, OtpSendResult } from './OtpSender.js';
export { TwilioOtpProvider } from './twilio.provider.js';
export { MetaCloudOtpProvider } from './metaCloud.provider.js';
export { ConsoleOtpProvider } from './console.provider.js';
export { DemoOtpProvider } from './demo.provider.js';

let activeProvider: INotificationProvider | null = null;
let customOtpSender: OtpSender | null = null;
let cachedFactoryOtpSender: { provider: OtpProviderName; instance: OtpSender } | null = null;

/**
 * Factory returning the configured NotificationProvider singleton
 * Selectable via NOTIFICATION_PROVIDER environment variable ('mock' | 'twilio' | 'whatsapp_cloud' | 'sms')
 */
export function getNotificationProvider(): INotificationProvider {
  if (activeProvider) {
    return activeProvider;
  }

  const providerType = (process.env.NOTIFICATION_PROVIDER || 'mock').toLowerCase();

  switch (providerType) {
    case 'twilio':
      activeProvider = new TwilioProvider();
      break;
    case 'whatsapp_cloud':
      activeProvider = new WhatsAppCloudProvider();
      break;
    case 'sms':
      activeProvider = new SmsProvider();
      break;
    case 'mock':
    default:
      activeProvider = new MockProvider();
      break;
  }

  return activeProvider;
}

export function setNotificationProvider(provider: INotificationProvider): void {
  activeProvider = provider;
}

function createOtpSender(providerName: OtpProviderName): OtpSender {
  switch (providerName) {
    case 'twilio_whatsapp':
      return new TwilioOtpProvider();
    case 'meta_cloud':
      return new MetaCloudOtpProvider();
    case 'demo':
      return new DemoOtpProvider();
    case 'console':
    default:
      return new ConsoleOtpProvider();
  }
}

export function getOtpSender(): OtpSender {
  if (customOtpSender) {
    return customOtpSender;
  }

  const providerName = env.otpProvider;
  if (cachedFactoryOtpSender && cachedFactoryOtpSender.provider === providerName) {
    return cachedFactoryOtpSender.instance;
  }

  const instance = createOtpSender(providerName);
  cachedFactoryOtpSender = { provider: providerName, instance };
  return instance;
}

export function setOtpSender(sender: OtpSender | null): void {
  customOtpSender = sender;
  if (sender === null) {
    cachedFactoryOtpSender = null;
  }
}

export interface SandboxJoinHint {
  number: string;
  joinCode: string;
  whatsappUrl: string;
}

export interface PublicOtpConfig {
  otpChannel: OtpProviderName;
  sandboxJoinHint: SandboxJoinHint | null;
  demoEnabled: boolean;
}

const VALID_CHANNELS = new Set<string>(['twilio_whatsapp', 'meta_cloud', 'console', 'demo']);

/**
 * Public, secret-free OTP channel configuration exposed to the client via
 * GET /api/v1/config/public.
 */
export function getPublicOtpConfig(): PublicOtpConfig {
  const otpChannel: OtpProviderName =
    customOtpSender && VALID_CHANNELS.has(customOtpSender.name)
      ? (customOtpSender.name as OtpProviderName)
      : env.otpProvider;

  let sandboxJoinHint: SandboxJoinHint | null = null;
  if (otpChannel === 'twilio_whatsapp') {
    const rawNumber = env.twilioWhatsappFrom.replace(/^whatsapp:/i, '').trim() || '+14155238886';
    const displayNumber = formatTwilioSandboxDisplay(rawNumber);
    const digits = rawNumber.replace(/\D/g, '') || '14155238886';
    const joinCode = env.twilioSandboxJoinCode;
    const whatsappUrl = joinCode
      ? `https://wa.me/${digits}?text=${encodeURIComponent(`join ${joinCode}`)}`
      : `https://wa.me/${digits}`;

    sandboxJoinHint = {
      number: displayNumber,
      joinCode,
      whatsappUrl
    };
  }

  return {
    otpChannel,
    sandboxJoinHint,
    demoEnabled: env.demoMode
  };
}
