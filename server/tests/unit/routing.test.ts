import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertSafeProviderForDonor,
  INotificationProvider,
  MockProvider,
  resolveProviderForDonor,
  SeededDonorSendError,
  sendAlertToDonor,
  sendAlertWithProvider,
  SendNotificationOptions,
  setNotificationProvider
} from '../../src/services/notifications/index.js';

const SAMPLE_ALERT: SendNotificationOptions = {
  toPhone: '+919876543210',
  bloodGroup: 'O+',
  hospitalName: 'Apollo Emergency',
  distanceKm: 3.2,
  requestCode: 'RS-ROUTE1',
  requestLink: 'https://raktsetu.test/r/RS-ROUTE1',
  urgency: 'critical'
};

function createStubRealProvider(messageId = 'REAL_MSG_123'): INotificationProvider & { name: string } {
  return {
    name: 'custom_real',
    sendBloodRequestAlert: vi.fn().mockResolvedValue({
      success: true,
      provider: 'custom_real',
      providerMessageId: messageId
    })
  };
}

describe('Unit: Per-Donor Notification Routing & Seeded-Donor Production Safety Guard', () => {
  let prevNodeEnv: string | undefined;
  let prevNotifyProvider: string | undefined;
  let prevAllowSeeded: string | undefined;

  beforeEach(() => {
    prevNodeEnv = process.env.NODE_ENV;
    prevNotifyProvider = process.env.NOTIFY_PROVIDER;
    prevAllowSeeded = process.env.ALLOW_REAL_SEND_TO_SEEDED;

    setNotificationProvider(null);
    process.env.NOTIFY_PROVIDER = 'mock';
  });

  afterEach(() => {
    setNotificationProvider(null);
    vi.restoreAllMocks();

    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;

    if (prevNotifyProvider === undefined) delete process.env.NOTIFY_PROVIDER;
    else process.env.NOTIFY_PROVIDER = prevNotifyProvider;

    if (prevAllowSeeded === undefined) delete process.env.ALLOW_REAL_SEND_TO_SEEDED;
    else process.env.ALLOW_REAL_SEND_TO_SEEDED = prevAllowSeeded;
  });

  it('routes seeded donor (isSeeded: true) to MockProvider even when a real provider is configured', async () => {
    const customReal = createStubRealProvider();
    setNotificationProvider(customReal);

    const seededDonor = {
      isSeeded: true,
      whatsappVerified: true,
      consent: { whatsapp: true },
      whatsappOptInAt: new Date()
    };

    const resolved = resolveProviderForDonor(seededDonor);
    expect(resolved.provider).toBeInstanceOf(MockProvider);
    expect(resolved.providerName).toBe('mock');
    expect(resolved.reason).toBe('SEEDED_DONOR_MOCK_ONLY');

    const result = await sendAlertToDonor(seededDonor, {
      ...SAMPLE_ALERT,
      toPhone: '+91000012340001'
    });
    expect(result.success).toBe(true);
    expect(result.routedProvider).toBe('mock');
    expect(result.provider).toBe('mock');
    expect(customReal.sendBloodRequestAlert).not.toHaveBeenCalled();
  });

  it('routes real verified + opted-in donor to configured provider', async () => {
    const customReal = createStubRealProvider('MSG_real_donor_123');
    setNotificationProvider(customReal);

    const realVerifiedDonor = {
      isSeeded: false,
      whatsappVerified: true,
      consent: { whatsapp: true },
      whatsappOptInAt: new Date()
    };

    const resolved = resolveProviderForDonor(realVerifiedDonor);
    expect(resolved.provider).toBe(customReal);
    expect(resolved.providerName).toBe('custom_real');

    const result = await sendAlertToDonor(realVerifiedDonor, SAMPLE_ALERT);
    expect(result.success).toBe(true);
    expect(result.routedProvider).toBe('custom_real');
    expect(result.provider).toBe('custom_real');
    expect(result.providerMessageId).toBe('MSG_real_donor_123');
    expect(customReal.sendBloodRequestAlert).toHaveBeenCalledTimes(1);
  });

  it('does NOT route real donor missing whatsappVerified, consent.whatsapp, or whatsappOptInAt to real provider', async () => {
    const customReal = createStubRealProvider();
    setNotificationProvider(customReal);

    const incompleteDonors = [
      {
        donor: {
          isSeeded: false,
          whatsappVerified: false,
          consent: { whatsapp: true },
          whatsappOptInAt: new Date()
        }
      },
      {
        donor: {
          isSeeded: false,
          whatsappVerified: true,
          consent: { whatsapp: false },
          whatsappOptInAt: new Date()
        }
      },
      {
        donor: {
          isSeeded: false,
          whatsappVerified: true,
          consent: { whatsapp: true },
          whatsappOptInAt: undefined
        }
      }
    ];

    for (const { donor } of incompleteDonors) {
      const resolved = resolveProviderForDonor(donor);
      expect(resolved.provider).toBeNull();
      expect(resolved.providerName).toBe('none');
      expect(resolved.reason).toBe('DONOR_NOT_WHATSAPP_OPTED_IN');

      const dispatchRes = await sendAlertToDonor(donor, SAMPLE_ALERT);
      expect(dispatchRes.success).toBe(false);
      expect(dispatchRes.provider).toBe('none');
      expect(dispatchRes.routedProvider).toBe('none');
      expect(dispatchRes.error).toBe('DONOR_NOT_WHATSAPP_OPTED_IN');
    }

    expect(customReal.sendBloodRequestAlert).not.toHaveBeenCalled();
  });

  describe('Hard Production Safety Guard (SeededDonorSendError)', () => {
    it('throws SeededDonorSendError in NODE_ENV=production when ALLOW_REAL_SEND_TO_SEEDED is unset or false', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_REAL_SEND_TO_SEEDED;

      const customReal = createStubRealProvider();
      const seededDonor = { isSeeded: true };

      expect(() => assertSafeProviderForDonor(seededDonor, 'custom_real')).toThrow(
        SeededDonorSendError
      );
      await expect(sendAlertWithProvider(seededDonor, SAMPLE_ALERT, customReal)).rejects.toThrow(
        SeededDonorSendError
      );
      await expect(sendAlertToDonor(seededDonor, SAMPLE_ALERT, customReal)).rejects.toThrow(
        SeededDonorSendError
      );

      process.env.ALLOW_REAL_SEND_TO_SEEDED = 'false';
      try {
        assertSafeProviderForDonor(seededDonor, 'custom_real');
        expect.unreachable('Expected SeededDonorSendError');
      } catch (err) {
        expect(err).toBeInstanceOf(SeededDonorSendError);
        expect((err as SeededDonorSendError).code).toBe('SEEDED_REAL_SEND_FORBIDDEN');
      }

      expect(() => assertSafeProviderForDonor(seededDonor, 'mock')).not.toThrow();
      expect(customReal.sendBloodRequestAlert).not.toHaveBeenCalled();
    });

    it('allows real provider dispatch for seeded donor in NODE_ENV=production when ALLOW_REAL_SEND_TO_SEEDED=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_REAL_SEND_TO_SEEDED = 'true';

      const customReal = createStubRealProvider('MSG_seeded_override_ok');
      const seededDonor = { isSeeded: true };

      expect(() => assertSafeProviderForDonor(seededDonor, 'custom_real')).not.toThrow();

      const res = await sendAlertToDonor(seededDonor, SAMPLE_ALERT, customReal);
      expect(res.success).toBe(true);
      expect(res.routedProvider).toBe('custom_real');
      expect(res.providerMessageId).toBe('MSG_seeded_override_ok');
      expect(customReal.sendBloodRequestAlert).toHaveBeenCalledTimes(1);
    });
  });
});
