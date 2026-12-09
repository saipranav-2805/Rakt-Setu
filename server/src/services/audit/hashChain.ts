import crypto from 'node:crypto';
import { AuditEvent, IAuditEvent } from '../../models/AuditEvent.js';

/**
 * Deterministic JSON stringifier (canonical JSON with sorted keys)
 * Ensures consistent hash generation across different runtimes and key orders
 */
export function canonicalJSON(obj: any): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }

  if (Array.isArray(obj)) {
    return `[${obj.map((item) => canonicalJSON(item)).join(',')}]`;
  }

  const sortedKeys = Object.keys(obj).sort();
  const pairs = sortedKeys.map((key) => `${JSON.stringify(key)}:${canonicalJSON(obj[key])}`);
  return `{${pairs.join(',')}}`;
}

/**
 * Computes SHA-256 hash from prevHash and canonicalJSON representation of the event
 */
export function computeEventHash(prevHash: string, eventData: Record<string, any>): string {
  const content = prevHash + canonicalJSON(eventData);
  return crypto.createHash('sha256').update(content).digest('hex');
}

export const GENESIS_HASH = '0'.repeat(64);

/**
 * Append a tamper-evident hash-chained audit event
 * Each event hashes the previous one, so tampering is detectable.
 */
const scopedAuditQueues = new Map<string, Promise<unknown>>();

/** Runs appends for one chainScope strictly one after another so two writers never share a prevHash. */
function enqueueScopedAppend<T>(chainScope: string, task: () => Promise<T>): Promise<T> {
  const prev = scopedAuditQueues.get(chainScope) ?? Promise.resolve();
  const next = prev.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined
  );
  scopedAuditQueues.set(chainScope, settled);
  return next.finally(() => {
    if (scopedAuditQueues.get(chainScope) === settled) {
      scopedAuditQueues.delete(chainScope);
    }
  });
}

export function appendAuditEvent(params: {
  requestId?: any;
  actor: string;
  type: string;
  payload: Record<string, any>;
  isDemo?: boolean;
  demoScenarioId?: string;
  demoExpiresAt?: Date;
  chainScope?: string;
}): Promise<IAuditEvent> {
  const isDemo = Boolean(params.isDemo);
  const chainScope =
    params.chainScope ||
    (isDemo && params.demoScenarioId ? `demo:${params.demoScenarioId}` : 'prod');
  return enqueueScopedAppend(chainScope, () => appendAuditEventNow(params, isDemo, chainScope));
}

async function appendAuditEventNow(
  params: Parameters<typeof appendAuditEvent>[0],
  isDemo: boolean,
  chainScope: string
): Promise<IAuditEvent> {

  // Get the most recent audit event in this chainScope so demo chains never pollute prod
  const lastEvent = await AuditEvent.findOne({ chainScope })
    .sort({ createdAt: -1, _id: -1 })
    .exec();
  const prevHash = lastEvent ? lastEvent.hash : GENESIS_HASH;

  const eventData = {
    requestId: params.requestId ? String(params.requestId) : null,
    actor: params.actor,
    type: params.type,
    payload: params.payload
  };

  const hash = computeEventHash(prevHash, eventData);

  const auditRecord = new AuditEvent({
    requestId: params.requestId,
    actor: params.actor,
    type: params.type,
    payload: params.payload,
    prevHash,
    hash,
    isDemo,
    ...(params.demoScenarioId !== undefined ? { demoScenarioId: params.demoScenarioId } : {}),
    chainScope,
    ...(params.demoExpiresAt !== undefined ? { demoExpiresAt: params.demoExpiresAt } : {})
  });

  return await auditRecord.save();
}

/**
 * Verify integrity of the audit chain for a given chainScope (defaults to 'prod')
 */
export async function verifyAuditChain(
  chainScope = 'prod'
): Promise<{ valid: boolean; count: number; brokenAtId?: string }> {
  const events = await AuditEvent.find({ chainScope }).sort({ createdAt: 1, _id: 1 }).exec();
  let expectedPrevHash = GENESIS_HASH;

  for (const event of events) {
    if (event.prevHash !== expectedPrevHash) {
      return { valid: false, count: events.length, brokenAtId: String(event._id) };
    }

    const eventData = {
      requestId: event.requestId ? String(event.requestId) : null,
      actor: event.actor,
      type: event.type,
      payload: event.payload
    };

    const calculatedHash = computeEventHash(event.prevHash, eventData);
    if (calculatedHash !== event.hash) {
      return { valid: false, count: events.length, brokenAtId: String(event._id) };
    }

    expectedPrevHash = event.hash;
  }

  return { valid: true, count: events.length };
}
