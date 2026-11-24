import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { app } from './app.js';
import { resumeActiveRequests } from './services/waveService.js';

const PORT = parseInt(process.env.PORT || '5000', 10);
const MONGODB_URI = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/raktsetu';

async function bootstrap() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log(`[Database] Connected to MongoDB at ${MONGODB_URI}`);

    // Resume any in-flight active requests across server restarts
    await resumeActiveRequests();

    const server = app.listen(PORT, () => {
      console.log(`[RaktSetu API] Server listening on port ${PORT}`);
      console.log(`[Health] http://localhost:${PORT}/health`);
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
