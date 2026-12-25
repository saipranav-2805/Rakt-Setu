import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { env, validateEnv } from './config/env.js';
import { app } from './app.js';
import {
  reconcileActiveRequests,
  resetWaveSchedulerForTests,
  startSchedulerCron,
  stopSchedulerCron
} from './services/waveService.js';
import { sseManager } from './services/sse/sseManager.js';
import { logTimingSummary, startTimingSummaries } from './middlewares/requestMetrics.js';
import { logger } from './utils/logger.js';

async function bootstrap() {
  try {
    validateEnv();

    await mongoose.connect(env.mongodbUri);
    // The connection string holds the database password, so only the database name is logged.
    logger.info('[Database] Connected to MongoDB', { database: mongoose.connection.name });

    // Resume active requests after a restart, then keep a backup sweep running for missed waves.
    await reconcileActiveRequests();
    startSchedulerCron();
    startTimingSummaries();
    logger.info('[Scheduler] Wave scheduler running in the API process');

    const server = app.listen(env.port, () => {
      logger.info(`[RaktSetu API] Server listening on port ${env.port}`);
    });

    // Graceful Shutdown
    let isShuttingDown = false;
    const gracefulShutdown = async (signal: string) => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      logger.info(`[RaktSetu API] Received ${signal}. Starting graceful shutdown...`);

      logTimingSummary();
      stopSchedulerCron();
      resetWaveSchedulerForTests();
      sseManager.stopHeartbeat();
      sseManager.closeAllClients();

      server.close(async () => {
        logger.info('[RaktSetu API] HTTP server closed.');
        try {
          await mongoose.disconnect();
          logger.info('[Database] MongoDB connection closed.');
          process.exit(0);
        } catch (err) {
          logger.error('[RaktSetu API] Error during shutdown', err);
          process.exit(1);
        }
      });

      setTimeout(() => {
        logger.error('[RaktSetu API] Shutdown timed out. Forcing exit.');
        process.exit(1);
      }, 5000).unref();
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  } catch (err) {
    logger.error('[Bootstrap Error]', err);
    process.exit(1);
  }
}

bootstrap();
