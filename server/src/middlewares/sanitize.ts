import { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger.js';

const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_META_WEBHOOK_DOT_KEYS = new Set(['hub.mode', 'hub.challenge', 'hub.verify_token']);

function isTraversableObject(value: unknown): value is Record<string, unknown> | unknown[] {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (Buffer.isBuffer(value) || value instanceof Date || value instanceof RegExp) {
    return false;
  }
  return true;
}

/**
 * Recursively detects any object key starting with '$' (MongoDB query/update operator).
 */
export function hasNoSqlInjectionOperator(
  value: unknown,
  seen = new WeakSet<object>()
): boolean {
  if (!isTraversableObject(value)) {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.some((item) => hasNoSqlInjectionOperator(item, seen));
  }

  for (const key of Object.keys(value)) {
    if (key.startsWith('$')) {
      return true;
    }
    if (hasNoSqlInjectionOperator(value[key], seen)) {
      return true;
    }
  }

  return false;
}

interface SanitizeOptions {
  allowedDotKeys?: Set<string>;
}

/**
 * Recursively strips prototype-pollution keys ('__proto__', 'constructor', 'prototype'),
 * '$'-prefixed keys, and '.'-containing keys in-place without reassigning Express 5 read-only getters.
 */
export function sanitizeInPlace(
  value: unknown,
  options: SanitizeOptions = {},
  seen = new WeakSet<object>()
): number {
  if (!isTraversableObject(value)) {
    return 0;
  }
  if (seen.has(value)) {
    return 0;
  }
  seen.add(value);

  let strippedCount = 0;

  if (Array.isArray(value)) {
    for (const item of value) {
      strippedCount += sanitizeInPlace(item, options, seen);
    }
    return strippedCount;
  }

  for (const key of Object.keys(value)) {
    const isProtoKey = PROTOTYPE_POLLUTION_KEYS.has(key);
    const isDollarKey = key.startsWith('$');
    const isDotKey = key.includes('.') && !options.allowedDotKeys?.has(key);

    if (isProtoKey || isDollarKey || isDotKey) {
      Reflect.deleteProperty(value, key);
      strippedCount += 1;
      continue;
    }

    strippedCount += sanitizeInPlace(value[key], options, seen);
  }

  return strippedCount;
}

/**
 * Middleware that blocks MongoDB '$'-operator injection with HTTP 400 and
 * recursively sanitizes req.body, req.query, and req.params in-place.
 */
export function sanitizeInput(req: Request, res: Response, next: NextFunction): void {
  if (
    hasNoSqlInjectionOperator(req.body) ||
    hasNoSqlInjectionOperator(req.query) ||
    hasNoSqlInjectionOperator(req.params)
  ) {
    logger.warn(`[Sanitize] Rejected NoSQL injection operator on ${req.method} ${req.path}`);
    res.status(400).json({
      success: false,
      error: 'Invalid input characters detected',
      code: 'VALIDATION_ERROR'
    });
    return;
  }

  const isMetaWebhookChallenge =
    req.method === 'GET' && req.path.startsWith('/api/v1/webhooks/whatsapp');

  sanitizeInPlace(req.body);
  sanitizeInPlace(
    req.query,
    isMetaWebhookChallenge ? { allowedDotKeys: ALLOWED_META_WEBHOOK_DOT_KEYS } : {}
  );
  sanitizeInPlace(req.params);

  next();
}
