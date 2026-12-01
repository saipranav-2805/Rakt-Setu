import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { env, validateEnv } from './config/env.js';
import {
  reconcileActiveRequests,
  resetWaveSchedulerForTests,
  startSchedulerCron,
  stopSchedulerCron
} from './services/waveService.js';

/**
 * Standalone Background Worker Entrypoint (RUN_WORKER_IN_API=false companion).
 * Polls MongoDB on a fast 2-second cron interval and maintains in-memory wave/expiry timers.
 */
async function bootstrapWorker() {
  try {
    validateEnv();

    await mongoose.connect(env.mongodbUri);
    console.log(`[Worker] Connected to MongoDB at ${env.mongodbUri}`);

    const summary = await reconcileActiveRequests();
    console.log(
      `[Worker] Initial reconciliation complete: expired=${summary.expiredCount}, resumed=${summary.resumedCount}`
    );

    startSchedulerCron('*/2 * * * * *');
    console.log('[Worker] Standalone wave scheduler running (poll=*/2 * * * * *)');

    let isShuttingDown = false;
    const gracefulShutdown = async (signal: string) => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      console.log(`[Worker] Received ${signal}. Starting graceful shutdown...`);

      stopSchedulerCron();
      resetWaveSchedulerForTests();

      const forceExitTimer = setTimeout(() => {
        console.error('[Worker] Shutdown timed out. Forcing exit.');
        process.exit(1);
      }, 5000);
      forceExitTimer.unref();

      try {
        await mongoose.disconnect();
        console.log('[Worker] MongoDB connection closed.');
        clearTimeout(forceExitTimer);
        process.exit(0);
      } catch (err) {
        console.error('[Worker] Error during shutdown:', err);
        clearTimeout(forceExitTimer);
        process.exit(1);
      }
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  } catch (err) {
    console.error('[Worker Bootstrap Error]', err);
    process.exit(1);
  }
}

bootstrapWorker();
