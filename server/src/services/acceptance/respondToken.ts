import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

const RESPOND_TOKEN_TYPE = 'respond';
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

export interface RespondTokenPayload {
  requestId: string;
  donorId: string;
}

/**
 * Sign a link token that proves "this donor was notified about this request".
 * It is embedded in the respond link, so a donor can answer without logging in,
 * but nobody can answer on behalf of another donor by editing the URL.
 */
export function signRespondToken(
  payload: RespondTokenPayload,
  ttlSeconds: number = DEFAULT_TTL_SECONDS
): string {
  return jwt.sign({ ...payload, typ: RESPOND_TOKEN_TYPE }, env.otpHmacSecret, {
    expiresIn: ttlSeconds
  });
}

export function verifyRespondToken(token: string): RespondTokenPayload | null {
  try {
    const decoded = jwt.verify(token, env.otpHmacSecret) as Partial<RespondTokenPayload> & {
      typ?: string;
    };
    if (decoded.typ !== RESPOND_TOKEN_TYPE || !decoded.requestId || !decoded.donorId) {
      return null;
    }
    return { requestId: String(decoded.requestId), donorId: String(decoded.donorId) };
  } catch {
    return null;
  }
}
