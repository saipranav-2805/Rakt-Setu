import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicStatsResponse, statsAPI } from '../../services/api';
import { readStoredStats, storeStats } from '../../services/statsCache';
import { TourProvider } from '../../tour/TourContext';
import { createIdempotencyKeeper } from '../../utils/idempotency';
import HomePage from '../HomePage';
import { reloadForNewVersion } from '../lazyPages';

vi.mock('../../components/BloodDrop', () => ({ default: () => null }));

const run = { sampleCount: 0, medianDispatchMs: null };
const stats = (real: number) =>
  ({
    success: true,
    donors: { seeded: 7, real, total: 7 + real },
    dispatch: { demoRuns: run, realRuns: run, allRuns: run },
    waveEngine: { waveCount: 4, maxRadiusKm: 50, waves: [{ waveNumber: 1, radiusKm: 5, delayMinutes: 0 }] }
  }) as PublicStatsResponse;

const renderHome = () =>
  render(
    <MemoryRouter>
      <TourProvider>
        <HomePage />
      </TourProvider>
    </MemoryRouter>
  );

describe('Home page numbers', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows placeholders on a first visit, then the numbers', async () => {
    vi.spyOn(statsAPI, 'getPublicStats').mockResolvedValue({ data: stats(1234) } as never);
    renderHome();
    expect(screen.getAllByText('Loading')).toHaveLength(4);
    expect(await screen.findByText('1,234')).toBeInTheDocument();
    expect(readStoredStats()?.donors.real).toBe(1234);
    expect(statsAPI.getPublicStats).toHaveBeenCalledTimes(1);
  });

  it('shows the last visit’s numbers at once and keeps them if the server fails', async () => {
    storeStats(stats(4321));
    const get = vi.spyOn(statsAPI, 'getPublicStats').mockRejectedValue(new Error('asleep'));
    renderHome();
    expect(screen.getByText('4,321')).toBeInTheDocument();
    await vi.waitFor(() => expect(get.mock.settledResults[0]?.type).toBe('rejected'));
    expect(screen.getByText('4,321')).toBeInTheDocument();
  });

  it('ignores stored numbers it cannot read', () => {
    localStorage.setItem('raktsetu_stats_v1', '{"donors":{}}');
    expect(readStoredStats()).toBeNull();
    localStorage.setItem('raktsetu_stats_v1', 'not json');
    expect(readStoredStats()).toBeNull();
  });
});

describe('Page files missing after a deploy', () => {
  it('reloads once, then reports the error instead of looping', async () => {
    sessionStorage.clear();
    const reload = vi.fn();
    const missing = new Error('Failed to fetch dynamically imported module');
    void reloadForNewVersion(missing, reload);
    expect(reload).toHaveBeenCalledTimes(1);
    await expect(reloadForNewVersion(missing, reload)).rejects.toBe(missing);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('Idempotency keys', () => {
  it('stay the same for a repeated submission and change with its content', () => {
    const keyFor = createIdempotencyKeeper();
    const first = keyFor({ units: 2 });
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(keyFor({ units: 2 })).toBe(first);
    expect(keyFor({ units: 3 })).not.toBe(first);
    expect(createIdempotencyKeeper()({ units: 2 })).not.toBe(first);
  });
});
