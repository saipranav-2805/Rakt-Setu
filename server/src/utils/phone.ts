import crypto from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js';

/**
 * Normalize a phone number string to strict E.164 format (defaults to India 'IN').
 * Returns null if the input cannot be parsed or is invalid.
 */
export function normalizePhoneE164(input: string): string | null {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  const parsed = parsePhoneNumberFromString(trimmed, 'IN');
  if (!parsed || !parsed.isValid()) {
    return null;
  }

  return parsed.number;
}

/**
 * Mask an E.164 phone number for safe display and audit logging (e.g. '+91•••••1234').
 * Keeps up to 3 leading prefix chars, 5 bullets, and the last 4 digits.
 */
export function maskPhone(phoneE164: string): string {
  if (!phoneE164 || typeof phoneE164 !== 'string') {
    return '•••••';
  }

  const trimmed = phoneE164.trim();
  if (trimmed.length <= 4) {
    return '•••••';
  }

  const suffix = trimmed.slice(-4);
  const maxPrefixLen = Math.min(3, Math.max(0, trimmed.length - 4));
  const prefix = trimmed.slice(0, maxPrefixLen);
  return `${prefix}•••••${suffix}`;
}

/**
 * Compute an HMAC-SHA256 digest of a normalized E.164 phone number for audit records.
 */
export function hashPhone(phoneE164: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(phoneE164).digest('hex');
}
