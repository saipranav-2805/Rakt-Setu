import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import authRoutes from './routes/authRoutes.js';
import donorRoutes from './routes/donorRoutes.js';
import requestRoutes from './routes/requestRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import demoRoutes from './routes/demoRoutes.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { sanitizeInput } from './middlewares/sanitize.js';
import { getPublicOtpConfig } from './services/notifications/index.js';
import { getPublicStats } from './services/stats/statsService.js';

export const app = express();

app.set('trust proxy', 1);

app.use(helmet());

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, or same-origin SSR)
      if (!origin) {
        return callback(null, true);
      }
      const allowedOrigins = env.clientOrigins;
      if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      const previewRegex = env.corsPreviewRegex;
      if (previewRegex && previewRegex.test(origin)) {
        return callback(null, true);
      }
      // Deny unauthorized origins cleanly without emitting CORS headers
      return callback(null, false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'Last-Event-ID']
  })
);
app.use(cookieParser());
const captureRawBody = (req: express.Request, _res: express.Response, buf: Buffer): void => {
  (req as any).rawBody = buf;
};
app.use(express.json({ verify: captureRawBody }));
app.use(express.urlencoded({ extended: true, verify: captureRawBody }));
app.use(sanitizeInput);

// Production Rate Limiting
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Please try again later.' }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

// Cheap Health Check (zero DB queries)
app.get('/health', (_req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  res.status(200).json({
    ok: mongoConnected,
    status: mongoConnected ? 'ok' : 'degraded',
    uptime: Math.floor(process.uptime()),
    redis: 'disabled',
    mongo: mongoConnected ? 'connected' : 'disconnected',
    timestamp: new Date()
  });
});

// Public secret-free OTP & demo channel configuration
app.get('/api/v1/config/public', (req, res) => {
  res.status(200).json({
    success: true,
    ...getPublicOtpConfig()
  });
});

// Public real-time platform statistics
app.get('/api/v1/stats', async (_req, res, next) => {
  try {
    const stats = await getPublicStats();
    res.status(200).json({
      success: true,
      ...stats
    });
  } catch (err) {
    next(err);
  }
});

// Nearby reference facilities (Section 15)
app.get('/api/v1/facilities/nearby', (req, res) => {
  res.status(200).json({
    success: true,
    facilities: [
      { id: 'f1', name: 'City Red Cross Blood Bank', type: 'blood_bank', lat: 17.44, lng: 78.38, distanceKm: 2.4 },
      { id: 'f2', name: 'Apollo Main Emergency Wing', type: 'hospital', lat: 17.43, lng: 78.41, distanceKm: 4.1 },
      { id: 'f3', name: 'Government Civil Blood Centre', type: 'blood_bank', lat: 17.40, lng: 78.47, distanceKm: 7.2 }
    ]
  });
});

// Versioned API Routes (Blueprint Section 15) with targeted rate limiters
app.use('/api/v1/auth', authLimiter, authRoutes);
app.use('/api/v1/donors', globalLimiter, donorRoutes);
app.use('/api/v1/requests', globalLimiter, requestRoutes);
app.use('/api/v1/webhooks', webhookRoutes);
app.use('/api/v1/admin', globalLimiter, adminRoutes);
app.use(
  '/api/v1/demo',
  (_req, res, next) => {
    if (!env.demoEnabled) {
      res.status(404).json({
        success: false,
        error: 'Interactive demo mode is disabled',
        code: 'DEMO_DISABLED'
      });
      return;
    }
    next();
  },
  demoRoutes
);

app.use(errorHandler);
