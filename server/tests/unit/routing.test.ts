import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertSafeProviderForDonor,
  MockProvider,
  resolveProviderForDonor,
  SeededDonorSendError,
  sendAlertToDonor,
  sendAlertWithProvider,
  SendNotificationOptions,
  setNotificationProvider,
  TwilioProvider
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

describe('Unit: Per-Donor Notification Routing & Seeded-Donor Production Safety Guard', () => {
  let prevNodeEnv: string | undefined;
  let prevNotifyProvider: string | undefined;
  let prevAllowSeeded: string | undefined;
  let prevTwilioSid: string | undefined;
  let prevTwilioToken: string | undefined;
  let prevTwilioFrom: string | undefined;

  beforeEach(() => {
    prevNodeEnv = process.env.NODE_ENV;
    prevNotifyProvider = process.env.NOTIFY_PROVIDER;
    prevAllowSeeded = process.env.ALLOW_REAL_SEND_TO_SEEDED;
    prevTwilioSid = process.env.TWILIO_ACCOUNT_SID;
    prevTwilioToken = process.env.TWILIO_AUTH_TOKEN;
    prevTwilioFrom = process.env.TWILIO_WHATSAPP_FROM;

    setNotificationProvider(null);
    process.env.NOTIFY_PROVIDER = 'twilio_whatsapp';
    process.env.TWILIO_ACCOUNT_SID = 'AC_test_routing_sid';
    process.env.TWILIO_AUTH_TOKEN = 'test_routing_auth_token';
    process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+14155238886';
  });

  afterEach(() => {
    setNotificationProvider(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;

    if (prevNotifyProvider === undefined) delete process.env.NOTIFY_PROVIDER;
    else process.env.NOTIFY_PROVIDER = prevNotifyProvider;

    if (prevAllowSeeded === undefined) delete process.env.ALLOW_REAL_SEND_TO_SEEDED;
    else process.env.ALLOW_REAL_SEND_TO_SEEDED = prevAllowSeeded;

    if (prevTwilioSid === undefined) delete process.env.TWILIO_ACCOUNT_SID;
    else process.env.TWILIO_ACCOUNT_SID = prevTwilioSid;

    if (prevTwilioToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTwilioToken;

    if (prevTwilioFrom === undefined) delete process.env.TWILIO_WHATSAPP_FROM;
    else process.env.TWILIO_WHATSAPP_FROM = prevTwilioFrom;
  });

  it('routes seeded donor (isSeeded: true) to MockProvider even when NOTIFY_PROVIDER=twilio_whatsapp', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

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
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('routes real verified + opted-in donor to configured TwilioProvider when NOTIFY_PROVIDER=twilio_whatsapp', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ sid: 'SM_real_donor_123' })
    });
    vi.stubGlobal('fetch', fetchMock);

    const realVerifiedDonor = {
      isSeeded: false,
      whatsappVerified: true,
      consent: { whatsapp: true },
      whatsappOptInAt: new Date()
    };

    const resolved = resolveProviderForDonor(realVerifiedDonor);
    expect(resolved.provider).toBeInstanceOf(TwilioProvider);
    expect(resolved.providerName).toBe('twilio_whatsapp');

    const result = await sendAlertToDonor(realVerifiedDonor, SAMPLE_ALERT);
    expect(result.success).toBe(true);
    expect(result.routedProvider).toBe('twilio_whatsapp');
    expect(result.provider).toBe('twilio_whatsapp');
    expect(result.providerMessageId).toBe('SM_real_donor_123');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT route real donor missing whatsappVerified, consent.whatsapp, or whatsappOptInAt to real provider', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const incompleteDonors = [
      {
        label: 'missing whatsappVerified',
        donor: {
          isSeeded: false,
          whatsappVerified: false,
          consent: { whatsapp: true },
          whatsappOptInAt: new Date()
        }
      },
      {
        label: 'missing consent.whatsapp',
        donor: {
          isSeeded: false,
          whatsappVerified: true,
          consent: { whatsapp: false },
          whatsappOptInAt: new Date()
        }
      },
      {
        label: 'missing whatsappOptInAt',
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

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('Hard Production Safety Guard (SeededDonorSendError)', () => {
    it('throws SeededDonorSendError in NODE_ENV=production when ALLOW_REAL_SEND_TO_SEEDED is unset or false', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.ALLOW_REAL_SEND_TO_SEEDED;

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      const seededDonor = { isSeeded: true };
      const twilio = new TwilioProvider();

      // Unset ALLOW_REAL_SEND_TO_SEEDED
      expect(() => assertSafeProviderForDonor(seededDonor, 'twilio_whatsapp')).toThrow(
        SeededDonorSendError
      );
      await expect(sendAlertWithProvider(seededDonor, SAMPLE_ALERT, twilio)).rejects.toThrow(
        SeededDonorSendError
      );
      await expect(sendAlertToDonor(seededDonor, SAMPLE_ALERT, twilio)).rejects.toThrow(
        SeededDonorSendError
      );

      // Explicitly false ALLOW_REAL_SEND_TO_SEEDED
      process.env.ALLOW_REAL_SEND_TO_SEEDED = 'false';
      try {
        assertSafeProviderForDonor(seededDonor, 'twilio_whatsapp');
        expect.unreachable('Expected SeededDonorSendError');
      } catch (err) {
        expect(err).toBeInstanceOf(SeededDonorSendError);
        expect((err as SeededDonorSendError).code).toBe('SEEDED_REAL_SEND_FORBIDDEN');
      }
      await expect(sendAlertWithProvider(seededDonor, SAMPLE_ALERT, twilio)).rejects.toThrow(
        SeededDonorSendError
      );
      await expect(sendAlertToDonor(seededDonor, SAMPLE_ALERT, twilio)).rejects.toThrow(
        SeededDonorSendError
      );

      // Mock provider remains allowed even in production
      expect(() => assertSafeProviderForDonor(seededDonor, 'mock')).not.toThrow();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('allows real provider dispatch for seeded donor in NODE_ENV=production when ALLOW_REAL_SEND_TO_SEEDED=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_REAL_SEND_TO_SEEDED = 'true';

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({ sid: 'SM_seeded_override_ok' })
      });
      vi.stubGlobal('fetch', fetchMock);

      const seededDonor = { isSeeded: true };
      const twilio = new TwilioProvider();

      expect(() => assertSafeProviderForDonor(seededDonor, 'twilio_whatsapp')).not.toThrow();

      const res = await sendAlertToDonor(seededDonor, SAMPLE_ALERT, twilio);
      expect(res.success).toBe(true);
      expect(res.routedProvider).toBe('twilio_whatsapp');
      expect(res.providerMessageId).toBe('SM_seeded_override_ok');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
