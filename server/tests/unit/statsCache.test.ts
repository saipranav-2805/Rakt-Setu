import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getPublicStats } = vi.hoisted(() => ({ getPublicStats: vi.fn() }));
vi.mock('../../src/services/stats/statsService.js', () => ({ getPublicStats }));

import { app } from '../../src/app.js';
import { clearPublicStatsCache, getCachedPublicStats } from '../../src/services/stats/statsCache.js';

describe('Unit: public stats cache and limit', () => {
  beforeEach(() => {
    clearPublicStatsCache();
    getPublicStats.mockReset();
    getPublicStats.mockResolvedValue({ donors: { total: 1 } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares one query between visitors who arrive together', async () => {
    await Promise.all([getCachedPublicStats(), getCachedPublicStats(), getCachedPublicStats()]);
    expect(getPublicStats).toHaveBeenCalledTimes(1);
  });

  it('reads the database again after a minute', async () => {
    vi.useFakeTimers();
    await getCachedPublicStats();
    vi.advanceTimersByTime(59_000);
    await getCachedPublicStats();
    expect(getPublicStats).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2_000);
    await getCachedPublicStats();
    expect(getPublicStats).toHaveBeenCalledTimes(2);
  });

  it('does not remember a failure', async () => {
    getPublicStats.mockRejectedValueOnce(new Error('database down'));
    await expect(getCachedPublicStats()).rejects.toThrow('database down');
    await expect(getCachedPublicStats()).resolves.toEqual({ donors: { total: 1 } });
  });

  it('answers 429 after 60 requests a minute from one address, without affecting others', async () => {
    const hit = (ip: string) => request(app).get('/api/v1/stats').set('X-Forwarded-For', ip);
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++) statuses.push((await hit('203.0.113.7')).status);
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
    expect((await hit('203.0.113.8')).status).toBe(200);
  });
});
