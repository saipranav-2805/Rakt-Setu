import { afterEach, describe, expect, it } from 'vitest';
import {
  ConsoleEmailSender,
  maskEmail,
  setEmailSender
} from '../../src/services/email/EmailSender.js';
import { donorAlertEmail, otpEmail } from '../../src/services/email/templates.js';
import { EmailOtpProvider } from '../../src/services/notifications/email.provider.js';
import { OtpDeliveryError } from '../../src/services/notifications/OtpSender.js';
import { signRespondToken, verifyRespondToken } from '../../src/services/acceptance/respondToken.js';

describe('email channel', () => {
  afterEach(() => setEmailSender(null));

  it('masks the local part of an address', () => {
    expect(maskEmail('pranav@example.com')).toBe('p•••@example.com');
  });

  it('puts the code in the subject and body of the OTP email', () => {
    const message = otpEmail('a@b.co', '123456', 5);
    expect(message.subject).toContain('123456');
    expect(message.text).toContain('5 minutes');
    expect(message.html).toContain('123456');
  });

  it('escapes user-controlled text in donor alert emails', () => {
    const message = donorAlertEmail({
      to: 'd@x.io',
      donorName: '<b>Eve</b>',
      bloodGroup: 'O-',
      hospitalName: '<script>alert(1)</script>',
      distanceKm: 3.2,
      requestCode: 'RS-ABC123',
      requestLink: 'https://app.example/respond/RS-ABC123?t=abc',
      urgency: 'critical'
    });
    expect(message.html).not.toContain('<script>');
    expect(message.subject).toMatch(/^Urgent:/);
  });

  it('EmailOtpProvider sends the code to the given address', async () => {
    const sender = new ConsoleEmailSender();
    setEmailSender(sender);
    await new EmailOtpProvider().send('+919999999999', '654321', { purpose: 'login', email: 'me@mail.test' });
    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0].to).toBe('me@mail.test');
    expect(sender.sent[0].text).toContain('654321');
  });

  it('EmailOtpProvider refuses to send without an address', async () => {
    setEmailSender(new ConsoleEmailSender());
    await expect(
      new EmailOtpProvider().send('+919999999999', '654321', { purpose: 'login' })
    ).rejects.toBeInstanceOf(OtpDeliveryError);
  });
});

describe('respond token', () => {
  const ids = { requestId: '64b000000000000000000001', donorId: '64b000000000000000000002' };

  it('round-trips and rejects tampering', () => {
    const token = signRespondToken(ids);
    expect(verifyRespondToken(token)).toEqual(ids);
    expect(verifyRespondToken(token.slice(0, -2) + 'xx')).toBeNull();
    expect(verifyRespondToken('not-a-token')).toBeNull();
  });

  it('rejects an expired token', () => {
    expect(verifyRespondToken(signRespondToken(ids, -10))).toBeNull();
  });
});

import { classifyEmailFailure } from '../../src/services/email/EmailSender.js';

describe('classifyEmailFailure', () => {
  it('maps common Brevo refusals to safe reason codes', () => {
    expect(classifyEmailFailure(401, 'We have detected you are using an unrecognised IP address 1.2.3.4')).toBe('EMAIL_IP_BLOCKED');
    expect(classifyEmailFailure(400, 'Sender is not valid. Validate your sender or authenticate your domain')).toBe('EMAIL_SENDER_UNVERIFIED');
    expect(classifyEmailFailure(401, 'Key not found')).toBe('EMAIL_KEY_INVALID');
    expect(classifyEmailFailure(403, 'Your account is not yet activated')).toBe('EMAIL_ACCOUNT_INACTIVE');
    expect(classifyEmailFailure(null, '')).toBe('EMAIL_UNREACHABLE');
    expect(classifyEmailFailure(500, 'Internal error')).toBe('EMAIL_REJECTED');
  });
});
