import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { Acceptance } from '../../src/models/Acceptance.js';
import { AuditEvent } from '../../src/models/AuditEvent.js';
import { Donor } from '../../src/models/Donor.js';
import { NotificationModel } from '../../src/models/Notification.js';
import { RequestModel } from '../../src/models/Request.js';
import { User } from '../../src/models/User.js';
import { WebhookEvent } from '../../src/models/WebhookEvent.js';

const WEBHOOK_PATH = '/api/v1/webhooks/whatsapp';
const TEST_PUBLIC_API_URL = 'https://api.raktsetu.test';
const TEST_TWILIO_AUTH_TOKEN = 'twilio_test_auth_token_secret_32chars';

/**
 * Computes real Twilio X-Twilio-Signature (HMAC-SHA1 base64) over:
 *   fullUrl + sorted(key + value) for form-encoded params.
 */
function signTwilioFormWebhook(
  fullUrl: string,
  params: Record<string, string>,
  authToken: string
): string {
  const sortedKeys = Object.keys(params).sort();
  let payload = fullUrl;
  for (const key of sortedKeys) {
    payload += key + (params[key] ?? '');
  }
  return crypto.createHmac('sha1', authToken).update(payload, 'utf8').digest('base64');
}

describe('API Integration: Twilio WhatsApp Webhooks & Atomic Acceptance Deduplication', () => {
  const MONGODB_TEST_URI = process.env.MONGODB_TEST_URI || 'mongodb://localhost:27017/raktsetu_test';

  let prevPublicApiUrl: string | undefined;
  let prevTwilioAuthToken: string | undefined;

  const createdUserIds: mongoose.Types.ObjectId[] = [];
  const createdDonorIds: mongoose.Types.ObjectId[] = [];
  const createdRequestIds: mongoose.Types.ObjectId[] = [];
  const createdNotificationIds: mongoose.Types.ObjectId[] = [];
  const createdWebhookEventIds: string[] = [];

  let phoneCounter = 1;
  function nextTestPhone(): string {
    const suffix = String(phoneCounter++).padStart(4, '0');
    return `+91984410${suffix}`;
  }

  let codeCounter = 1;
  function nextRequestCode(): string {
    const suffix = String(codeCounter++).padStart(4, '0');
    return `RS-WH-${suffix}`;
  }

  async function createTestRequesterAndRequest(unitsNeeded = 2) {
    const reqUser = await User.create({
      phone: nextTestPhone(),
      name: 'Webhook Test Requester',
      role: 'requester',
      status: 'active',
      phoneVerifiedAt: new Date()
    });
    createdUserIds.push(reqUser._id as mongoose.Types.ObjectId);

    const reqDoc = await RequestModel.create({
      code: nextRequestCode(),
      requesterId: reqUser._id,
      patient: { age: 34, gender: 'male', bloodGroup: 'O+' },
      unitsNeeded,
      unitsConfirmed: 0,
      hospital: {
        name: 'Apollo Emergency',
        address: 'Jubilee Hills, Hyderabad',
        location: { type: 'Point', coordinates: [78.41, 17.43] }
      },
      urgency: 'critical',
      compatibleGroups: ['O+', 'O-'],
      state: 'MATCHING',
      currentWave: 1,
      expiresAt: new Date(Date.now() + 2 * 3600 * 1000)
    });
    createdRequestIds.push(reqDoc._id as mongoose.Types.ObjectId);

    return { reqUser, reqDoc };
  }

  async function createTestDonorWithNotification(
    requestId: mongoose.Types.ObjectId,
    opts?: {
      providerMessageId?: string;
      status?: 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
      createdAt?: Date;
    }
  ) {
    const donorUser = await User.create({
      phone: nextTestPhone(),
      name: 'Webhook Test Donor',
      role: 'donor',
      status: 'active',
      phoneVerifiedAt: new Date()
    });
    createdUserIds.push(donorUser._id as mongoose.Types.ObjectId);

    const donor = await Donor.create({
      userId: donorUser._id,
      bloodGroup: 'O+',
      gender: 'male',
      dob: new Date('1995-01-15'),
      weightKg: 70,
      location: { type: 'Point', coordinates: [78.42, 17.43] },
      city: 'Hyderabad',
      pincode: '500001',
      maxTravelKm: 15,
      nextEligibleAt: new Date(Date.now() - 86400000),
      availability: 'available',
      isSeeded: false,
      whatsappVerified: true,
      whatsappOptInAt: new Date(),
      consent: { contact: true, whatsapp: true, version: '1.0', at: new Date() }
    });
    createdDonorIds.push(donor._id as mongoose.Types.ObjectId);

    const notif = await NotificationModel.create({
      requestId,
      donorId: donor._id,
      wave: 1,
      channel: 'whatsapp',
      providerMessageId: opts?.providerMessageId || `SM_${crypto.randomUUID()}`,
      status: opts?.status || 'SENT',
      sentAt: new Date(),
      response: null,
      ...(opts?.createdAt ? { createdAt: opts.createdAt } : {})
    });
    createdNotificationIds.push(notif._id as mongoose.Types.ObjectId);

    return { donorUser, donor, notif };
  }

  async function sendSignedTwilioWebhook(
    params: Record<string, string>,
    override?: { url?: string; authToken?: string; omitSignature?: boolean }
  ) {
    const signingUrl = override?.url ?? `${TEST_PUBLIC_API_URL}${WEBHOOK_PATH}`;
    const signingToken = override?.authToken ?? TEST_TWILIO_AUTH_TOKEN;
    const encodedBody = new URLSearchParams(params).toString();

    if (params.MessageSid) {
      const statusOrBody = params.MessageStatus || params.SmsStatus || params.Body || '';
      const hash = crypto
        .createHash('sha256')
        .update(String(statusOrBody), 'utf8')
        .digest('hex')
        .slice(0, 16);
      createdWebhookEventIds.push(`twilio:${params.MessageSid}:${hash}`);
    }

    const req = request(app)
      .post(WEBHOOK_PATH)
      .set('Content-Type', 'application/x-www-form-urlencoded');

    if (!override?.omitSignature) {
      const sig = signTwilioFormWebhook(signingUrl, params, signingToken);
      req.set('X-Twilio-Signature', sig);
    }

    return req.send(encodedBody);
  }

  beforeAll(async () => {
    await mongoose.connect(MONGODB_TEST_URI);
  });

  beforeEach(() => {
    prevPublicApiUrl = process.env.PUBLIC_API_URL;
    prevTwilioAuthToken = process.env.TWILIO_AUTH_TOKEN;
    process.env.PUBLIC_API_URL = TEST_PUBLIC_API_URL;
    process.env.TWILIO_AUTH_TOKEN = TEST_TWILIO_AUTH_TOKEN;
  });

  afterEach(async () => {
    if (prevPublicApiUrl === undefined) delete process.env.PUBLIC_API_URL;
    else process.env.PUBLIC_API_URL = prevPublicApiUrl;

    if (prevTwilioAuthToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevTwilioAuthToken;

    await Promise.all([
      createdWebhookEventIds.length
        ? WebhookEvent.deleteMany({ eventId: { $in: createdWebhookEventIds } })
        : Promise.resolve(),
      createdNotificationIds.length
        ? NotificationModel.deleteMany({ _id: { $in: createdNotificationIds } })
        : Promise.resolve(),
      createdRequestIds.length
        ? Acceptance.deleteMany({ requestId: { $in: createdRequestIds } })
        : Promise.resolve(),
      createdRequestIds.length
        ? AuditEvent.deleteMany({ requestId: { $in: createdRequestIds.map((id) => id.toString()) } })
        : Promise.resolve(),
      createdRequestIds.length
        ? RequestModel.deleteMany({ _id: { $in: createdRequestIds } })
        : Promise.resolve(),
      createdDonorIds.length
        ? Donor.deleteMany({ _id: { $in: createdDonorIds } })
        : Promise.resolve(),
      createdUserIds.length
        ? User.deleteMany({ _id: { $in: createdUserIds } })
        : Promise.resolve()
    ]);

    createdWebhookEventIds.length = 0;
    createdNotificationIds.length = 0;
    createdRequestIds.length = 0;
    createdDonorIds.length = 0;
    createdUserIds.length = 0;
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });

  describe('1. Twilio Signature Verification', () => {
    it('rejects missing X-Twilio-Signature with 401', async () => {
      const res = await sendSignedTwilioWebhook(
        {
          MessageSid: `SM_nosig_${Date.now()}`,
          From: 'whatsapp:+919844109999',
          Body: 'YES'
        },
        { omitSignature: true }
      );

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('rejects signature computed with wrong TWILIO_AUTH_TOKEN with 401', async () => {
      const res = await sendSignedTwilioWebhook(
        {
          MessageSid: `SM_badtok_${Date.now()}`,
          From: 'whatsapp:+919844109999',
          Body: 'YES'
        },
        { authToken: 'wrong_auth_token_value' }
      );

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });

    it('rejects signature computed against mismatched PUBLIC_API_URL with 401', async () => {
      const res = await sendSignedTwilioWebhook(
        {
          MessageSid: `SM_badurl_${Date.now()}`,
          From: 'whatsapp:+919844109999',
          Body: 'YES'
        },
        { url: `https://wrong-domain.example.com${WEBHOOK_PATH}` }
      );

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    });
  });

  describe('2. Webhook Idempotency', () => {
    it('replaying identical MessageSid + Body inserts only 1 WebhookEvent and ignores replay (200)', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(2);
      const { donorUser } = await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId);
      const sid = `SM_idem_body_${crypto.randomUUID()}`;

      const params = {
        MessageSid: sid,
        From: `whatsapp:${donorUser.phone}`,
        Body: 'YES'
      };

      const first = await sendSignedTwilioWebhook(params);
      expect(first.status).toBe(200);
      expect(first.text).toContain('<Response><Message>');

      const second = await sendSignedTwilioWebhook(params);
      expect(second.status).toBe(200);
      expect(second.body).toEqual({ success: true, message: 'Duplicate event ignored' });

      const eventId = `twilio:${sid}:${crypto.createHash('sha256').update('YES', 'utf8').digest('hex').slice(0, 16)}`;
      const events = await WebhookEvent.find({ eventId }).lean();
      expect(events).toHaveLength(1);

      // Should only increment unitsConfirmed once
      const updatedReq = await RequestModel.findById(reqDoc._id).lean();
      expect(updatedReq?.unitsConfirmed).toBe(1);
    });

    it('replaying identical MessageSid + MessageStatus inserts only 1 WebhookEvent and ignores replay (200)', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(2);
      const sid = `SM_idem_status_${crypto.randomUUID()}`;
      await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId, {
        providerMessageId: sid,
        status: 'QUEUED'
      });

      const params = {
        MessageSid: sid,
        MessageStatus: 'sent'
      };

      const first = await sendSignedTwilioWebhook(params);
      expect(first.status).toBe(200);

      const second = await sendSignedTwilioWebhook(params);
      expect(second.status).toBe(200);
      expect(second.body).toEqual({ success: true, message: 'Duplicate event ignored' });

      const eventId = `twilio:${sid}:${crypto.createHash('sha256').update('sent', 'utf8').digest('hex').slice(0, 16)}`;
      const events = await WebhookEvent.find({ eventId }).lean();
      expect(events).toHaveLength(1);
    });
  });

  describe('3. Out-of-Order Status Callbacks', () => {
    it('keeps NotificationModel.status at READ when read arrives before delivered and sent', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(1);
      const sid = `SM_ooo_read_${crypto.randomUUID()}`;
      const { notif } = await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId, {
        providerMessageId: sid,
        status: 'QUEUED'
      });

      const r1 = await sendSignedTwilioWebhook({ MessageSid: sid, MessageStatus: 'read' });
      expect(r1.status).toBe(200);
      expect((await NotificationModel.findById(notif._id).lean())?.status).toBe('READ');

      const r2 = await sendSignedTwilioWebhook({ MessageSid: sid, MessageStatus: 'delivered' });
      expect(r2.status).toBe(200);
      expect((await NotificationModel.findById(notif._id).lean())?.status).toBe('READ');

      const r3 = await sendSignedTwilioWebhook({ MessageSid: sid, MessageStatus: 'sent' });
      expect(r3.status).toBe(200);
      expect((await NotificationModel.findById(notif._id).lean())?.status).toBe('READ');
    });

    it('keeps NotificationModel.status at DELIVERED when delivered arrives before sent', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(1);
      const sid = `SM_ooo_deliv_${crypto.randomUUID()}`;
      const { notif } = await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId, {
        providerMessageId: sid,
        status: 'QUEUED'
      });

      const r1 = await sendSignedTwilioWebhook({ MessageSid: sid, MessageStatus: 'delivered' });
      expect(r1.status).toBe(200);
      expect((await NotificationModel.findById(notif._id).lean())?.status).toBe('DELIVERED');

      const r2 = await sendSignedTwilioWebhook({ MessageSid: sid, MessageStatus: 'sent' });
      expect(r2.status).toBe(200);
      expect((await NotificationModel.findById(notif._id).lean())?.status).toBe('DELIVERED');
    });
  });

  describe('4. Inbound Reply Parsing (YES / NO Multilingual)', () => {
    it.each(['yes', '  YES ', 'Haan', 'Avunu'])(
      'accepts inbound YES variant %j on donor most recent open notification and returns TwiML confirmation',
      async (bodyText) => {
        const { reqDoc: olderReq } = await createTestRequesterAndRequest(2);
        const { reqDoc: newerReq } = await createTestRequesterAndRequest(2);

        const donorUser = await User.create({
          phone: nextTestPhone(),
          name: 'Multilingual YES Donor',
          role: 'donor',
          status: 'active',
          phoneVerifiedAt: new Date()
        });
        createdUserIds.push(donorUser._id as mongoose.Types.ObjectId);

        const donor = await Donor.create({
          userId: donorUser._id,
          bloodGroup: 'O+',
          gender: 'male',
          dob: new Date('1994-07-10'),
          weightKg: 72,
          location: { type: 'Point', coordinates: [78.42, 17.43] },
          city: 'Hyderabad',
          pincode: '500001',
          maxTravelKm: 15,
          nextEligibleAt: new Date(Date.now() - 86400000),
          availability: 'available',
          isSeeded: false,
          whatsappVerified: true,
          whatsappOptInAt: new Date(),
          consent: { contact: true, whatsapp: true, version: '1.0', at: new Date() }
        });
        createdDonorIds.push(donor._id as mongoose.Types.ObjectId);

        const olderNotif = await NotificationModel.create({
          requestId: olderReq._id,
          donorId: donor._id,
          wave: 1,
          channel: 'whatsapp',
          providerMessageId: `SM_old_${crypto.randomUUID()}`,
          status: 'SENT',
          sentAt: new Date(Date.now() - 60000),
          createdAt: new Date(Date.now() - 60000),
          response: null
        });
        const newerNotif = await NotificationModel.create({
          requestId: newerReq._id,
          donorId: donor._id,
          wave: 1,
          channel: 'whatsapp',
          providerMessageId: `SM_new_${crypto.randomUUID()}`,
          status: 'SENT',
          sentAt: new Date(),
          createdAt: new Date(),
          response: null
        });
        createdNotificationIds.push(
          olderNotif._id as mongoose.Types.ObjectId,
          newerNotif._id as mongoose.Types.ObjectId
        );

        const res = await sendSignedTwilioWebhook({
          MessageSid: `SM_yes_${crypto.randomUUID()}`,
          From: `whatsapp:${donorUser.phone}`,
          Body: bodyText
        });

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/xml/);
        expect(res.text).toContain('<Response><Message>');
        expect(res.text.toLowerCase()).toContain('confirmed');

        const [updatedNewer, updatedOlder, updatedNewerReq, acceptance] = await Promise.all([
          NotificationModel.findById(newerNotif._id).lean(),
          NotificationModel.findById(olderNotif._id).lean(),
          RequestModel.findById(newerReq._id).lean(),
          Acceptance.findOne({ requestId: newerReq._id, donorId: donor._id }).lean()
        ]);

        expect(updatedNewer?.response).toBe('ACCEPTED');
        expect(updatedOlder?.response).toBeNull();
        expect(updatedNewerReq?.unitsConfirmed).toBe(1);
        expect(acceptance?.status).toBe('ACCEPTED');
      }
    );

    it.each(['no', 'kadhu'])(
      'declines inbound NO variant %j, marks notification DECLINED, increments Donor.stats.declined, and returns confirmation',
      async (bodyText) => {
        const { reqDoc } = await createTestRequesterAndRequest(2);
        const { donorUser, donor, notif } = await createTestDonorWithNotification(
          reqDoc._id as mongoose.Types.ObjectId
        );

        const res = await sendSignedTwilioWebhook({
          MessageSid: `SM_no_${crypto.randomUUID()}`,
          From: `whatsapp:${donorUser.phone}`,
          Body: bodyText
        });

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/text\/xml/);
        expect(res.text).toContain('<Response><Message>');
        expect(res.text.toLowerCase()).toContain('unavailable');

        const [updatedNotif, updatedDonor, updatedReq, acceptances] = await Promise.all([
          NotificationModel.findById(notif._id).lean(),
          Donor.findById(donor._id).lean(),
          RequestModel.findById(reqDoc._id).lean(),
          Acceptance.find({ requestId: reqDoc._id, donorId: donor._id }).lean()
        ]);

        expect(updatedNotif?.response).toBe('DECLINED');
        expect(updatedNotif?.respondedAt).toBeDefined();
        expect(updatedDonor?.stats.declined).toBe(1);
        expect(updatedReq?.unitsConfirmed).toBe(0);
        expect(acceptances).toHaveLength(0);
      }
    );
  });

  describe('5. Duplicate Acceptance Prevention (WhatsApp YES + Web Accept)', () => {
    it('sequentially calling WhatsApp YES then Web POST /accept creates only 1 Acceptance and increments unitsConfirmed by 1', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(3);
      const { donorUser, donor } = await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId);
      const donorJwt = jwt.sign(
        { userId: donorUser._id.toString(), role: donorUser.role },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );

      const waRes = await sendSignedTwilioWebhook({
        MessageSid: `SM_seq_yes_${crypto.randomUUID()}`,
        From: `whatsapp:${donorUser.phone}`,
        Body: 'YES'
      });
      expect(waRes.status).toBe(200);

      const webRes = await request(app)
        .post(`/api/v1/requests/${reqDoc._id.toString()}/accept`)
        .set('Authorization', `Bearer ${donorJwt}`)
        .send({ screeningAnswers: { feelingWell: true } });

      expect(webRes.status).toBe(200);
      expect(webRes.body.alreadyResponded).toBe(true);

      const [acceptances, updatedReq, updatedDonor] = await Promise.all([
        Acceptance.find({ requestId: reqDoc._id, donorId: donor._id }).lean(),
        RequestModel.findById(reqDoc._id).lean(),
        Donor.findById(donor._id).lean()
      ]);

      expect(acceptances).toHaveLength(1);
      expect(updatedReq?.unitsConfirmed).toBe(1);
      expect(updatedDonor?.stats.accepted).toBe(1);
    });

    it('concurrently firing WhatsApp YES and Web POST /accept via Promise.all creates ONLY ONE Acceptance and increments unitsConfirmed by ONLY 1', async () => {
      const { reqDoc } = await createTestRequesterAndRequest(3);
      const { donorUser, donor } = await createTestDonorWithNotification(reqDoc._id as mongoose.Types.ObjectId);
      const donorJwt = jwt.sign(
        { userId: donorUser._id.toString(), role: donorUser.role },
        env.jwtAccessSecret,
        { expiresIn: '15m' }
      );

      const [waRes, webRes] = await Promise.all([
        sendSignedTwilioWebhook({
          MessageSid: `SM_conc_yes_${crypto.randomUUID()}`,
          From: `whatsapp:${donorUser.phone}`,
          Body: 'YES'
        }),
        request(app)
          .post(`/api/v1/requests/${reqDoc._id.toString()}/accept`)
          .set('Authorization', `Bearer ${donorJwt}`)
          .send({ screeningAnswers: { feelingWell: true } })
      ]);

      expect(waRes.status).toBe(200);
      expect(webRes.status).toBe(200);

      const [acceptances, updatedReq, updatedDonor] = await Promise.all([
        Acceptance.find({ requestId: reqDoc._id, donorId: donor._id }).lean(),
        RequestModel.findById(reqDoc._id).lean(),
        Donor.findById(donor._id).lean()
      ]);

      expect(acceptances).toHaveLength(1);
      expect(acceptances[0].status).toBe('ACCEPTED');
      expect(updatedReq?.unitsConfirmed).toBe(1);
      expect(updatedDonor?.stats.accepted).toBe(1);
    });
  });
});
