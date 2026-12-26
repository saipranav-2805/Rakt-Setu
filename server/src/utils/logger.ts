import { pino } from 'pino';
import { maskPhone } from './phone.js';

const E164_IN_TEXT_REGEX = /(whatsapp:)?(\+\d{6,15})/gi;
const INDIAN_MOBILE_IN_TEXT_REGEX = /(?<![\w+])([6-9]\d{9})(?!\w)/g;

const PHONE_KEYS = new Set(['phone', 'donorphone', 'rawphone', 'from', 'to']);
const SENSITIVE_KEYS = new Set([
  'bloodgroup',
  'password',
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'cookie',
  'cookies',
  'codehash',
  'otp',
  'secret',
  'authtoken'
]);

/**
 * Redact phone numbers inside arbitrary log messages or standalone phone strings.
 */
export function redactPhone(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  const trimmed = input.trim();
  if (/^\+\d{6,15}$/.test(trimmed) || /^[6-9]\d{9}$/.test(trimmed)) {
    return maskPhone(trimmed);
  }

  return input
    .replace(E164_IN_TEXT_REGEX, (_full, prefix: string | undefined, number: string) => {
      return `${prefix || ''}${maskPhone(number)}`;
    })
    .replace(INDIAN_MOBILE_IN_TEXT_REGEX, (_full, number: string) => maskPhone(number));
}

/**
 * Recursively redact PII (phones, blood groups, tokens/secrets) from structured log payloads.
 */
export function redactLogValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return redactPhone(value);
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (value instanceof Error) {
    const errObj: Record<string, unknown> = {
      name: value.name,
      message: redactPhone(value.message || '')
    };
    const code = (value as Error & { code?: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') {
      errObj.code = code;
    }
    if (process.env.NODE_ENV === 'development' && value.stack) {
      errObj.stack = redactPhone(value.stack);
    }
    return errObj;
  }

  if (typeof value !== 'object') {
    return String(value);
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactLogValue(item, seen));
  }

  const output: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const normalizedKey = key.toLowerCase();
    const rawVal = (value as Record<string, unknown>)[key];

    if (PHONE_KEYS.has(normalizedKey)) {
      output[key] = typeof rawVal === 'string' ? maskPhone(rawVal) : '[REDACTED]';
      continue;
    }

    if (SENSITIVE_KEYS.has(normalizedKey)) {
      output[key] = '[REDACTED]';
      continue;
    }

    output[key] = redactLogValue(rawVal, seen);
  }

  return output;
}

/** One JSON object per line, which Render's log search and any log tool can filter by field. */
const output = pino({
  level: process.env.LOG_LEVEL?.trim() || (process.env.NODE_ENV === 'test' ? 'warn' : 'info'),
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) }
});

function writeLog(
  level: 'info' | 'warn' | 'error' | 'debug',
  message: string,
  meta?: unknown
): void {
  const safeMessage = redactPhone(message);
  if (meta === undefined) {
    output[level](safeMessage);
    return;
  }
  const safeMeta = redactLogValue(meta);
  const isPlainObject = typeof meta === 'object' && meta !== null && !Array.isArray(meta) && !(meta instanceof Error);
  output[level](isPlainObject ? (safeMeta as object) : { [meta instanceof Error ? 'error' : 'detail']: safeMeta }, safeMessage);
}

export const logger = {
  info: (message: string, meta?: unknown): void => writeLog('info', message, meta),
  warn: (message: string, meta?: unknown): void => writeLog('warn', message, meta),
  error: (message: string, meta?: unknown): void => writeLog('error', message, meta),
  debug: (message: string, meta?: unknown): void => writeLog('debug', message, meta)
};
