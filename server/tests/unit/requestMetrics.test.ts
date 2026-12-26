import express, { Router } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { percentile, recordTiming, requestMetrics, takeTimingSummary } from '../../src/middlewares/requestMetrics.js';

describe('Unit: request timings', () => {
  beforeEach(() => {
    takeTimingSummary();
  });

  it('computes nearest-rank percentiles', () => {
    const samples = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(samples, 50)).toBe(50);
    expect(percentile(samples, 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBe(0);
  });

  it('lists the slowest route first and starts a new period after each summary', () => {
    recordTiming('GET /fast', 5, false);
    recordTiming('GET /slow', 900, true);
    expect(takeTimingSummary()).toEqual([
      { route: 'GET /slow', count: 1, errors: 1, p50Ms: 900, p95Ms: 900, maxMs: 900 },
      { route: 'GET /fast', count: 1, errors: 0, p50Ms: 5, p95Ms: 5, maxMs: 5 }
    ]);
    expect(takeTimingSummary()).toEqual([]);
  });

  it('keeps only the latest samples of a busy route', () => {
    for (let i = 0; i < 500; i++) recordTiming('GET /busy', 1000, false);
    for (let i = 0; i < 500; i++) recordTiming('GET /busy', 10, false);
    expect(takeTimingSummary()[0]).toMatchObject({ count: 1000, maxMs: 10 });
  });

  it('labels requests by route pattern, so ids and tokens never reach the logs', async () => {
    const router = Router();
    router.get('/:code', (_req, res) => void res.json({ ok: true }));
    router.post('/:id/accept', (_req, _res, next) => next(new Error('boom')));
    const app = express();
    app.use(requestMetrics);
    app.get('/health', (_req, res) => void res.json({ ok: true }));
    app.use('/api/v1/requests', router);
    app.use((_err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ success: false });
    });

    await request(app).get('/health');
    await request(app).get('/api/v1/requests/RS-SECRET1');
    await request(app).post('/api/v1/requests/RS-SECRET1/accept?t=signed-token');
    await request(app).get('/wp-login.php');

    const summary = takeTimingSummary();
    expect(summary.map((r) => r.route).sort()).toEqual([
      'GET /api/v1/requests/:code',
      'GET unmatched',
      'POST /api/v1/requests/:id/accept'
    ]);
    expect(summary.find((r) => r.route.startsWith('POST'))?.errors).toBe(1);
  });
});
