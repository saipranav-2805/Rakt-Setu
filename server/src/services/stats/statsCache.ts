import { getPublicStats, PublicStats } from './statsService.js';

const STATS_TTL_MS = 60_000;

let cached: { expiresAt: number; stats: PublicStats } | null = null;
let inFlight: Promise<PublicStats> | null = null;

/**
 * Public stats read the whole audit history, so one result is kept in memory for a minute and
 * visitors who arrive together share a single query. Failures are not cached. The API is one
 * process; with several, each would keep its own copy.
 */
export function getCachedPublicStats(): Promise<PublicStats> {
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.stats);
  if (!inFlight) {
    const load: Promise<PublicStats> = getPublicStats()
      .then((stats) => {
        if (inFlight === load) cached = { stats, expiresAt: Date.now() + STATS_TTL_MS };
        return stats;
      })
      .finally(() => {
        if (inFlight === load) inFlight = null;
      });
    inFlight = load;
  }
  return inFlight;
}

export function clearPublicStatsCache(): void {
  cached = null;
  inFlight = null;
}
