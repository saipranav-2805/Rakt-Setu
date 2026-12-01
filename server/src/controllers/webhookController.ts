import { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { NotificationModel } from '../models/Notification.js';
import { Donor } from '../models/Donor.js';
import { User } from '../models/User.js';
import { NotificationStatus } from '../types/index.js';
import { normalizePhoneE164 } from '../utils/phone.js';
import {
  acceptRequestForDonor,
  declineRequestForDonor
} from '../services/acceptance/acceptService.js';

const YES_REPLY_REGEX = /^yes\b|^y$|^haan\b|^ha\b|^avunu\b/i;
const NO_REPLY_REGEX = /^no\b|^n$|^nahi\b|^nahin\b|^kadhu\b|^ledu\b/i;

export const STATUS_RANK: Record<NotificationStatus, number> = {
  QUEUED: 1,
  SENT: 2,
  FAILED: 2,
  DELIVERED: 3,
  READ: 4
};

const ALLOWED_PREVIOUS_STATUSES: Record<NotificationStatus, NotificationStatus[]> = {
  QUEUED: [],
  SENT: ['QUEUED'],
  FAILED: ['QUEUED', 'SENT'],
  DELIVERED: ['QUEUED', 'SENT', 'FAILED'],
  READ: ['QUEUED', 'SENT', 'FAILED', 'DELIVERED']
};

function safeTimingEqual(a: string, b: string, encoding: BufferEncoding = 'utf8'): boolean {
  const bufA = Buffer.from(a, encoding);
  const bufB = Buffer.from(b, encoding);
  if (bufA.length === 0 || bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getRawBodyBuffer(req: Request): Buffer {
  const rawBody = (req as any).rawBody;
  if (Buffer.isBuffer(rawBody)) {
    return rawBody;
  }
  if (typeof rawBody === 'string') {
    return Buffer.from(rawBody, 'utf8');
  }
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return Buffer.from(req.body, 'utf8');
  }
  return Buffer.alloc(0);
}

export function buildWebhookPublicUrl(req: Request): string {
  const baseUrl = env.publicApiUrl
    ? env.publicApiUrl.replace(/\/$/, '')
    : `${req.protocol}://${req.get('host')}`;
  return `${baseUrl}${req.originalUrl}`;
}

/**
 * Validate Twilio X-Twilio-Signature against the exact public URL and raw request body.
 */
export function validateTwilioSignature(req: Request, signatureHeader?: string): boolean {
  const authToken = env.twilioAuthToken || process.env.TWILIO_AUTH_TOKEN || '';
  if (!authToken || !signatureHeader) {
    return false;
  }

  const fullUrl = buildWebhookPublicUrl(req);
  const rawBodyBuf = getRawBodyBuffer(req);
  const contentType = (req.headers['content-type'] || '').toLowerCase();

  try {
    if (contentType.includes('application/json')) {
      const bodySha256 =
        typeof req.query.bodySHA256 === 'string' ? req.query.bodySHA256.trim() : '';
      if (!/^[0-9a-f]{64}$/i.test(bodySha256)) {
        return false;
      }

      const actualHash = crypto.createHash('sha256').update(rawBodyBuf).digest();
      const expectedHash = Buffer.from(bodySha256, 'hex');
      if (actualHash.length !== expectedHash.length || !crypto.timingSafeEqual(actualHash, expectedHash)) {
        return false;
      }

      const expectedSig = crypto
        .createHmac('sha1', authToken)
        .update(fullUrl, 'utf8')
        .digest('base64');
      return safeTimingEqual(signatureHeader, expectedSig, 'utf8');
    }

    const params = new URLSearchParams(rawBodyBuf.toString('utf8'));
    const sortedKeys = Array.from(new Set(params.keys())).sort();
    let data = fullUrl;
    for (const key of sortedKeys) {
      data += key + (params.get(key) ?? '');
    }

    const expectedSig = crypto
      .createHmac('sha1', authToken)
      .update(data, 'utf8')
      .digest('base64');
    return safeTimingEqual(signatureHeader, expectedSig, 'utf8');
  } catch {
    return false;
  }
}

/**
 * Verify Meta X-Hub-Signature-256 HMAC against raw request bytes.
 * Fails closed when WHATSAPP_APP_SECRET or the signature header is missing.
 */
export function verifyMetaSignature(rawBody: Buffer | string, signatureHeader?: string): boolean {
  const appSecret = env.whatsappAppSecret || process.env.WHATSAPP_APP_SECRET || '';
  if (!appSecret || !signatureHeader) {
    return false;
  }

  const expectedSignature = `sha256=${crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest('hex')}`;

  try {
    return safeTimingEqual(signatureHeader, expectedSignature, 'utf8');
  } catch {
    return false;
  }
}

function normalizeWebhookStatus(rawStatus: string): NotificationStatus | null {
  const upper = rawStatus.trim().toUpperCase();
  if (upper === 'UNDELIVERED') return 'FAILED';
  if (upper === 'SENDING') return 'QUEUED';
  if (
    upper === 'QUEUED' ||
    upper === 'SENT' ||
    upper === 'DELIVERED' ||
    upper === 'READ' ||
    upper === 'FAILED'
  ) {
    return upper;
  }
  return null;
}

/**
 * Inbound Webhook Receiver for Twilio WhatsApp & Meta WhatsApp Cloud API.
 * - Fails closed on missing/invalid signature (401)
 * - Enforces idempotency via unique eventId in webhook_events
 * - Preserves monotonic status rank against out-of-order callbacks
 * - Routes inbound YES/NO replies through shared atomic acceptRequestForDonor / declineRequestForDonor
 */
export async function handleWhatsAppWebhook(
  req: Request,
  res: Response,
  next?: NextFunction
): Promise<void> {
  try {
  // 1. Meta GET verification challenge
  if (req.method === 'GET') {
    const verifyToken =
      env.whatsappWebhookVerifyToken || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
    if (
      req.query['hub.challenge'] &&
      verifyToken &&
      req.query['hub.verify_token'] === verifyToken
    ) {
      res.status(200).send(req.query['hub.challenge']);
      return;
    }
    res.status(403).send('Verification failed');
    return;
  }

  // 2. Signature Verification (Twilio or Meta; fail closed if neither is present/valid)
  const twilioSignature = req.get('x-twilio-signature');
  const metaSignature = req.get('x-hub-signature-256');
  const rawBodyBuf = getRawBodyBuffer(req);

  let provider: 'twilio' | 'whatsapp';
  if (twilioSignature !== undefined) {
    provider = 'twilio';
    if (!validateTwilioSignature(req, twilioSignature)) {
      res.status(401).json({
        success: false,
        error: 'Invalid webhook signature',
        code: 'INVALID_WEBHOOK_SIGNATURE'
      });
      return;
    }
  } else if (metaSignature !== undefined) {
    provider = 'whatsapp';
    if (!verifyMetaSignature(rawBodyBuf, metaSignature)) {
      res.status(401).json({
        success: false,
        error: 'Invalid webhook signature',
        code: 'INVALID_WEBHOOK_SIGNATURE'
      });
      return;
    }
  } else {
    res.status(401).json({
      success: false,
      error: 'Invalid webhook signature',
      code: 'INVALID_WEBHOOK_SIGNATURE'
    });
    return;
  }

  const body = req.body ?? {};

  // Extract Meta or Twilio payload fields
  const entry = body.entry?.[0];
  const changes = entry?.changes?.[0];
  const value = changes?.value;
  const message = value?.messages?.[0];
  const statusUpdate = value?.statuses?.[0];

  const rawSid =
    body.MessageSid ||
    body.SmsSid ||
    message?.id ||
    statusUpdate?.id;
  const sid = rawSid || `evt_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const statusOrBody =
    body.MessageStatus ||
    body.SmsStatus ||
    body.Body ||
    statusUpdate?.status ||
    message?.text?.body ||
    '';

  const hash = crypto
    .createHash('sha256')
    .update(String(statusOrBody), 'utf8')
    .digest('hex')
    .slice(0, 16);
  const eventId = `${provider}:${sid}:${hash}`;

  // 3. Idempotency Check: Insert eventId with unique constraint
  try {
    await WebhookEvent.create({
      provider,
      eventId,
      receivedAt: new Date()
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      res.status(200).json({ success: true, message: 'Duplicate event ignored' });
      return;
    }
    throw err;
  }

  // 4. Out-of-order safe status updates (QUEUED:1 < SENT:2 / FAILED:2 < DELIVERED:3 < READ:4)
  const rawStatus = body.MessageStatus || body.SmsStatus || statusUpdate?.status || '';
  const normalizedStatus = rawStatus ? normalizeWebhookStatus(String(rawStatus)) : null;

  if (normalizedStatus && rawSid) {
    const allowedPrev = ALLOWED_PREVIOUS_STATUSES[normalizedStatus];
    if (allowedPrev.length > 0) {
      await NotificationModel.findOneAndUpdate(
        { providerMessageId: rawSid, status: { $in: allowedPrev } },
        { $set: { status: normalizedStatus } }
      );
    }
  }

  // 5. Inbound message reply parsing (YES / NO)
  const rawInboundText =
    typeof body.Body === 'string'
      ? body.Body
      : message?.type === 'text'
        ? String(message.text?.body || '')
        : '';
  const trimmedText = rawInboundText.trim();

  const rawFrom =
    typeof body.From === 'string'
      ? body.From
      : message?.from
        ? `+${String(message.from).replace(/^\+/, '')}`
        : '';

  let replyMessage = '';

  if (trimmedText && rawFrom) {
    const cleanedPhone = rawFrom.replace(/^whatsapp:/i, '').trim();
    const normalizedPhone = normalizePhoneE164(cleanedPhone);

    const isYes = YES_REPLY_REGEX.test(trimmedText);
    const isNo = !isYes && NO_REPLY_REGEX.test(trimmedText);

    if (normalizedPhone && (isYes || isNo)) {
      const user = await User.findOne({ phone: normalizedPhone });
      const donor = user ? await Donor.findOne({ userId: user._id }) : null;
      const pendingNotif = donor
        ? await NotificationModel.findOne({
            donorId: donor._id,
            response: null
          }).sort({ createdAt: -1 })
        : null;

      if (user && donor && pendingNotif) {
        if (isYes) {
          const acceptResult = await acceptRequestForDonor({
            requestIdOrCode: pendingNotif.requestId.toString(),
            donor,
            donorUser: user
          });
          replyMessage =
            acceptResult.message ||
            'Thank you! Your blood donation response has been recorded.';
        } else if (isNo) {
          await declineRequestForDonor({
            donor,
            donorUser: user,
            notificationId: pendingNotif._id as any
          });
          replyMessage =
            'Thank you for letting us know. You have been marked unavailable for this request.';
        }
      } else {
        replyMessage = 'No active blood request notification was found for your number.';
      }
    } else if (trimmedText) {
      replyMessage = 'Reply YES to confirm your blood donation or NO to decline.';
    }
  }

  await WebhookEvent.findOneAndUpdate({ eventId }, { processedAt: new Date() });

  if (provider === 'twilio' && trimmedText) {
    const acceptHeader = req.get('accept') || '';
    if (
      acceptHeader.includes('application/json') &&
      !acceptHeader.includes('text/xml') &&
      !acceptHeader.includes('*/*')
    ) {
      res.status(200).json({ success: true, processed: true, message: replyMessage });
      return;
    }

    res
      .status(200)
      .type('text/xml')
      .send(`<Response><Message>${escapeXml(replyMessage)}</Message></Response>`);
    return;
  }

  res.status(200).json({ success: true, processed: true });
  } catch (err) {
    if (next) {
      next(err);
      return;
    }
    throw err;
  }
}
