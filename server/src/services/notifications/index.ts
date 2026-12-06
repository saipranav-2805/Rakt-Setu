import { env, NotifyProviderName, OtpProviderName } from '../../config/env.js';
import {
  INotificationProvider,
  NotificationResult,
  SendNotificationOptions
} from './NotificationProvider.js';
import { MockProvider } from './MockProvider.js';
import { OtpSender } from './OtpSender.js';
import { ConsoleOtpProvider } from './console.provider.js';
import { DemoOtpProvider } from './demo.provider.js';
import { EmailOtpProvider } from './email.provider.js';

export type {
  INotificationProvider,
  NotificationResult,
  SendNotificationOptions
} from './NotificationProvider.js';
export { MockProvider } from './MockProvider.js';
export { OtpSender, OtpDeliveryError } from './OtpSender.js';
export type { OtpDeliveryErrorCode, OtpPurpose, OtpSendContext, OtpSendResult } from './OtpSender.js';
export { ConsoleOtpProvider } from './console.provider.js';
export { DemoOtpProvider } from './demo.provider.js';

let customNotificationProvider: INotificationProvider | null = null;
let cachedFactoryNotificationProvider: {
  provider: NotifyProviderName;
  instance: INotificationProvider;
} | null = null;
let mockNotificationProvider: MockProvider | null = null;

let customOtpSender: OtpSender | null = null;
let cachedFactoryOtpSender: { provider: OtpProviderName; instance: OtpSender } | null = null;

export class SeededDonorSendError extends Error {
  public readonly code = 'SEEDED_REAL_SEND_FORBIDDEN';

  constructor(message = 'Real notification dispatch to a seeded donor is forbidden in production') {
    super(message);
    this.name = 'SeededDonorSendError';
    Object.setPrototypeOf(this, SeededDonorSendError.prototype);
  }
}

export interface DonorRoutingSubject {
  isSeeded?: boolean;
  whatsappVerified?: boolean;
  whatsappOptInAt?: Date | null;
  consent?: { whatsapp?: boolean } | null;
}

export interface ResolvedDonorProvider {
  provider: INotificationProvider | null;
  providerName: string;
  reason?: string;
}

function createNotificationProvider(_providerName: NotifyProviderName): INotificationProvider {
  return new MockProvider();
}

function inferProviderName(provider: INotificationProvider): string {
  if (provider instanceof MockProvider) return 'mock';

  const named = provider as INotificationProvider & { name?: unknown; providerName?: unknown };
  if (typeof named.name === 'string' && named.name.trim()) return named.name.trim();
  if (typeof named.providerName === 'string' && named.providerName.trim()) {
    return named.providerName.trim();
  }
  return 'custom';
}

/**
 * Dedicated MockProvider singleton used for seeded/demo donors regardless of
 * the global NOTIFY_PROVIDER configuration.
 */
export function getMockNotificationProvider(): MockProvider {
  if (!mockNotificationProvider) {
    mockNotificationProvider = new MockProvider();
  }
  return mockNotificationProvider;
}

/**
 * Factory returning the configured NotificationProvider singleton.
 * Selectable via NOTIFY_PROVIDER (fallback NOTIFICATION_PROVIDER); only 'mock' is implemented.
 */
export function getNotificationProvider(): INotificationProvider {
  if (customNotificationProvider) {
    return customNotificationProvider;
  }

  const providerName = env.notifyProvider;
  if (
    cachedFactoryNotificationProvider &&
    cachedFactoryNotificationProvider.provider === providerName
  ) {
    return cachedFactoryNotificationProvider.instance;
  }

  const instance = createNotificationProvider(providerName);
  cachedFactoryNotificationProvider = { provider: providerName, instance };
  return instance;
}

export function setNotificationProvider(provider: INotificationProvider | null): void {
  customNotificationProvider = provider;
  if (provider === null) {
    cachedFactoryNotificationProvider = null;
  }
}

/**
 * Hard production safety guard preventing real-provider dispatch to seeded donors
 * unless ALLOW_REAL_SEND_TO_SEEDED=true is explicitly set.
 */
export function assertSafeProviderForDonor(
  donor: { isSeeded?: boolean },
  targetProviderName: string
): void {
  if (
    donor.isSeeded === true &&
    targetProviderName !== 'mock' &&
    targetProviderName !== 'none' &&
    env.isProduction &&
    !env.allowRealSendToSeeded
  ) {
    throw new SeededDonorSendError(
      `Blocked real notification dispatch via "${targetProviderName}" to seeded donor in production`
    );
  }
}

/**
 * Per-donor provider router:
 * - Seeded donors ALWAYS route to MockProvider.
 * - Real donors require whatsappVerified, consent.whatsapp, and whatsappOptInAt.
 */
export function resolveProviderForDonor(
  donor: DonorRoutingSubject,
  overrideRealProvider?: INotificationProvider
): ResolvedDonorProvider {
  if (donor.isSeeded === true) {
    return {
      provider: getMockNotificationProvider(),
      providerName: 'mock',
      reason: 'SEEDED_DONOR_MOCK_ONLY'
    };
  }

  const isWhatsAppEligible = Boolean(
    donor.whatsappVerified && donor.consent?.whatsapp && donor.whatsappOptInAt
  );

  if (!isWhatsAppEligible) {
    return {
      provider: null,
      providerName: 'none',
      reason: 'DONOR_NOT_WHATSAPP_OPTED_IN'
    };
  }

  if (overrideRealProvider) {
    return {
      provider: overrideRealProvider,
      providerName: inferProviderName(overrideRealProvider)
    };
  }

  const provider = getNotificationProvider();
  const providerName = customNotificationProvider
    ? inferProviderName(customNotificationProvider)
    : env.notifyProvider;

  return {
    provider,
    providerName
  };
}

/**
 * Routes and dispatches a blood request alert for a single donor with strict
 * seeded-donor isolation and production safety enforcement.
 */
export async function sendAlertToDonor(
  donor: DonorRoutingSubject,
  options: SendNotificationOptions,
  overrideRealProvider?: INotificationProvider
): Promise<NotificationResult & { routedProvider: string }> {
  if (donor.isSeeded === true && overrideRealProvider) {
    const forcedProviderName = inferProviderName(overrideRealProvider);
    assertSafeProviderForDonor(donor, forcedProviderName);

    if (forcedProviderName !== 'mock' && env.allowRealSendToSeeded) {
      const result = await overrideRealProvider.sendBloodRequestAlert(options);
      return { ...result, routedProvider: forcedProviderName };
    }

    const mockProvider = getMockNotificationProvider();
    const result = await mockProvider.sendBloodRequestAlert(options);
    return { ...result, routedProvider: 'mock' };
  }

  const resolved = resolveProviderForDonor(donor, overrideRealProvider);
  if (!resolved.provider) {
    return {
      success: false,
      provider: 'none',
      routedProvider: 'none',
      error: resolved.reason || 'DONOR_NOT_WHATSAPP_OPTED_IN'
    };
  }

  assertSafeProviderForDonor(donor, resolved.providerName);
  const result = await resolved.provider.sendBloodRequestAlert(options);
  return { ...result, routedProvider: resolved.providerName };
}

/**
 * Explicitly dispatches an alert using a caller-supplied provider after
 * enforcing the seeded-donor production safety guard.
 */
export async function sendAlertWithProvider(
  donor: DonorRoutingSubject,
  options: SendNotificationOptions,
  provider: INotificationProvider
): Promise<NotificationResult & { routedProvider: string }> {
  const providerName = inferProviderName(provider);
  assertSafeProviderForDonor(donor, providerName);
  const result = await provider.sendBloodRequestAlert(options);
  return { ...result, routedProvider: providerName };
}

function createOtpSender(providerName: OtpProviderName): OtpSender {
  switch (providerName) {
    case 'demo':
      return new DemoOtpProvider();
    case 'email':
      return new EmailOtpProvider();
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

export interface PublicOtpConfig {
  otpChannel: OtpProviderName;
  sandboxJoinHint: null;
  demoEnabled: boolean;
}

const VALID_CHANNELS = new Set<string>(['console', 'demo', 'email']);

/**
 * Public, secret-free OTP channel configuration exposed to the client via
 * GET /api/v1/config/public.
 */
export function getPublicOtpConfig(): PublicOtpConfig {
  const otpChannel: OtpProviderName =
    customOtpSender && VALID_CHANNELS.has(customOtpSender.name)
      ? (customOtpSender.name as OtpProviderName)
      : env.otpProvider;

  return {
    otpChannel,
    sandboxJoinHint: null,
    demoEnabled: env.demoMode
  };
}
