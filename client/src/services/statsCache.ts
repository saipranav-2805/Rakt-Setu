import type { PublicStatsResponse } from './api';

const STATS_STORAGE_KEY = 'raktsetu_stats_v1';

/** The numbers from the last visit, shown at once while fresh ones load. */
export function readStoredStats(): PublicStatsResponse | null {
  try {
    const stats = JSON.parse(localStorage.getItem(STATS_STORAGE_KEY) || 'null');
    const usable =
      typeof stats?.donors?.seeded === 'number' &&
      typeof stats?.donors?.real === 'number' &&
      Array.isArray(stats?.waveEngine?.waves);
    return usable ? stats : null;
  } catch {
    return null;
  }
}

export function storeStats(stats: PublicStatsResponse): void {
  try {
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Storage can be full or blocked; the numbers are simply fetched again next time.
  }
}
