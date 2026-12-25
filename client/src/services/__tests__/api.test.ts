import { AxiosError, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  REQUEST_TIMEOUT_MS,
  SERVER_AWAKE_EVENT,
  api,
  authAPI,
  isServerWaking,
  markServerAwake,
  markServerWaking,
  requestsAPI,
  statsAPI,
  waitForServerAwake
} from '../api';

type Reply = { status: number; data?: unknown } | 'network-error' | 'timeout';

/** Replaces the network: each call takes the next reply. */
function serverReplies(...replies: Reply[]) {
  const calls: InternalAxiosRequestConfig[] = [];
  api.defaults.adapter = async (config) => {
    calls.push(config);
    const reply = replies.shift() ?? { status: 200, data: { success: true } };
    if (reply === 'network-error') throw new AxiosError('Network Error', 'ERR_NETWORK', config, {});
    if (reply === 'timeout') throw new AxiosError('timeout', 'ECONNABORTED', config, {});
    const response: AxiosResponse = { data: reply.data, status: reply.status, statusText: '', headers: {}, config };
    if (reply.status >= 400) throw new AxiosError('Failed', 'ERR_BAD_RESPONSE', config, {}, response);
    return response;
  };
  return calls;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const originalAdapter = api.defaults.adapter;
const ASLEEP: Reply = { status: 502, data: '<html>Bad gateway</html>' };

describe('API client while the server sleeps', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    markServerAwake();
    api.defaults.adapter = originalAdapter;
    vi.useRealTimers();
  });

  it('gives every request a timeout longer than a cold start', () => {
    expect(api.defaults.timeout).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(60_000);
  });

  it('holds requests until the server is up instead of failing them', async () => {
    const calls = serverReplies();
    markServerWaking();
    const pending = authAPI.sendOtp('+919800000000');
    await tick();
    expect(calls).toHaveLength(0);
    markServerAwake();
    await pending;
    expect(calls).toHaveLength(1);
  });

  it('repeats a read that hit a sleeping server', async () => {
    const calls = serverReplies(ASLEEP, { status: 200, data: { success: true } });
    const pending = statsAPI.getPublicStats();
    await vi.waitFor(() => expect(isServerWaking()).toBe(true));
    markServerAwake();
    expect((await pending).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it('repeats request creation with the same idempotency key', async () => {
    const calls = serverReplies('timeout');
    const pending = requestsAPI.create({ unitsNeeded: 2 }, 'key-0123456789abcdef');
    await vi.waitFor(() => expect(isServerWaking()).toBe(true));
    markServerAwake();
    await pending;
    expect(calls.map((c) => JSON.parse(c.data))).toEqual(
      Array(2).fill({ unitsNeeded: 2, idempotencyKey: 'key-0123456789abcdef' })
    );
  });

  it('never repeats an action that might run twice', async () => {
    const calls = serverReplies(ASLEEP);
    await expect(authAPI.sendOtp('+919800000000')).rejects.toMatchObject({ status: 502 });
    expect(calls).toHaveLength(1);
    expect(isServerWaking()).toBe(true);
  });

  it('gives up after one repeat, so a broken endpoint cannot loop', async () => {
    const calls = serverReplies(ASLEEP, ASLEEP);
    const pending = statsAPI.getPublicStats();
    const outcome = expect(pending).rejects.toMatchObject({ status: 502 });
    await vi.waitFor(() => expect(isServerWaking()).toBe(true));
    markServerAwake();
    await outcome;
    expect(calls).toHaveLength(2);
    expect(isServerWaking()).toBe(false);
  });

  it('does not mistake an error from the API itself for a sleeping server', async () => {
    serverReplies({ status: 502, data: { success: false, error: 'Could not send the email' } });
    await expect(authAPI.sendOtp('+919800000000')).rejects.toThrow('Could not send the email');
    expect(isServerWaking()).toBe(false);
  });

  it('explains timeouts and lost connections in plain words', async () => {
    serverReplies('timeout');
    await expect(authAPI.sendOtp('+919800000000')).rejects.toThrow('took too long');
    markServerAwake();
    serverReplies('network-error');
    const err = (await authAPI.sendOtp('+919800000000').catch((e) => e)) as ApiError;
    expect(err.message).toContain('Could not reach the server');
  });

  it('stops waiting after the limit, and announces a wake-up only once', async () => {
    vi.useFakeTimers();
    const awake = vi.fn();
    window.addEventListener(SERVER_AWAKE_EVENT, awake);
    markServerAwake(); // already awake: nothing to announce
    markServerWaking();
    const waiting = waitForServerAwake(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await waiting).toBe(false);
    markServerAwake();
    markServerAwake();
    expect(awake).toHaveBeenCalledTimes(1);
    window.removeEventListener(SERVER_AWAKE_EVENT, awake);
  });
});
