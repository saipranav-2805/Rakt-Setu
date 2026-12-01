import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { env, validateEnv } from './config/env.js';
import { app } from './app.js';
import { resumeActiveRequests } from './services/waveService.js';

async function bootstrap() {
  try {
    validateEnv();

    await mongoose.connect(env.mongodbUri);
    console.log(`[Database] Connected to MongoDB at ${env.mongodbUri}`);

    // Resume any in-flight active requests across server restarts
    await resumeActiveRequests();

    const server = app.listen(env.port, () => {
      console.log(`[RaktSetu API] Server listening on port ${env.port}`);
      console.log(`[Health] http://localhost:${env.port}/health`);
    });

    // Graceful Shutdown
    let isShuttingDown = false;
    const gracefulShutdown = async (signal: string) => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      console.log(`[RaktSetu API] Received ${signal}. Starting graceful shutdown...`);

      server.close(async () => {
        console.log('[RaktSetu API] HTTP server closed.');
        try {
          await mongoose.disconnect();
          console.log('[Database] MongoDB connection closed.');
          process.exit(0);
        } catch (err) {
          console.error('[RaktSetu API] Error during shutdown:', err);
          process.exit(1);
        }
      });

      setTimeout(() => {
        console.error('[RaktSetu API] Shutdown timed out. Forcing exit.');
        process.exit(1);
      }, 5000).unref();
    };

    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  } catch (err) {
    console.error('[Bootstrap Error]', err);
    process.exit(1);
  }
}

bootstrap();
