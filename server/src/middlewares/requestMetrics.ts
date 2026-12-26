import { NextFunction, Request, Response } from 'express';
import { logger } from '../utils/logger.js';

const SAMPLES_PER_ROUTE = 500;
const SUMMARY_INTERVAL_MS = 15 * 60 * 1000;

interface RouteTimings {
  count: number;
  errors: number;
  durations: number[];
}

const routes = new Map<string, RouteTimings>();
let summaryTimer: NodeJS.Timeout | null = null;

/** Nearest-rank percentile: the value that `p` percent of the samples don't exceed. */
export function percentile(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

export function recordTiming(route: string, durationMs: number, failed: boolean): void {
  const timings = routes.get(route) ?? { count: 0, errors: 0, durations: [] };
  timings.durations[timings.count % SAMPLES_PER_ROUTE] = durationMs; // keep only the latest samples
  timings.count += 1;
  if (failed) timings.errors += 1;
  routes.set(route, timings);
}

/** Response times per route since the last call, slowest first. Reading them starts a new period. */
export function takeTimingSummary() {
  const summary = Array.from(routes, ([route, { count, errors, durations }]) => ({
    route,
    count,
    errors,
    p50Ms: Math.round(percentile(durations, 50)),
    p95Ms: Math.round(percentile(durations, 95)),
    maxMs: Math.round(Math.max(...durations))
  })).sort((a, b) => b.p95Ms - a.p95Ms);
  routes.clear();
  return summary;
}

function routePattern(req: Request): string {
  if (!req.route) return 'unmatched';
  const path = String(req.route.path);
  if (path.startsWith('/api/')) return path;
  // Routers are mounted at /api/v1/<name>. Express clears req.baseUrl once a handler fails, so the
  // mount comes from the URL's first three parts, which never hold an id or token.
  const mount = req.originalUrl.split('?')[0].split('/').slice(0, 4).join('/');
  return `${mount}${path === '/' ? '' : path}`;
}

/**
 * Logs every API request and collects its response time. It logs the route pattern, not the URL:
 * URLs carry donors' signed reply tokens and people's coordinates, which don't belong in logs.
 */
export function requestMetrics(req: Request, res: Response, next: NextFunction): void {
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    // A live stream stays open for minutes, so its duration says nothing about speed.
    if (req.path === '/health' || String(res.getHeader('Content-Type')).includes('text/event-stream')) return;
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    const route = `${req.method} ${routePattern(req)}`;
    recordTiming(route, durationMs, res.statusCode >= 500);
    logger[res.statusCode >= 500 ? 'error' : 'info']('request', {
      route,
      status: res.statusCode,
      durationMs: Math.round(durationMs)
    });
  });
  next();
}

export function startTimingSummaries(): void {
  if (summaryTimer) return;
  summaryTimer = setInterval(logTimingSummary, SUMMARY_INTERVAL_MS);
  summaryTimer.unref();
}

export function logTimingSummary(): void {
  const summary = takeTimingSummary();
  if (summary.length > 0) logger.info('response times', { routes: summary });
}
