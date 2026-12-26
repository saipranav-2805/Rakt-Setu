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
import demoRoutes from './routes/demoRoutes.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { sanitizeInput } from './middlewares/sanitize.js';
import { getPublicOtpConfig } from './services/notifications/index.js';
import { getCachedPublicStats } from './services/stats/statsCache.js';
import { requestMetrics } from './middlewares/requestMetrics.js';
import { z } from 'zod';
import { reverseGeocode } from './services/geo/reverseGeocode.js';
import { getLiveOverview } from './services/live/liveOverview.js';

const coordsQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180)
});

export const app = express();

app.set('trust proxy', 1);

app.use(requestMetrics);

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
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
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

const statsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests. Please try again in a minute.' }
});

// Cheap Health Check (zero DB queries)
app.get('/health', (_req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;
  res.status(200).json({
    ok: mongoConnected,
    status: mongoConnected ? 'ok' : 'degraded',
    uptime: Math.floor(process.uptime()),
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
app.get('/api/v1/stats', statsLimiter, async (_req, res, next) => {
  try {
    const stats = await getCachedPublicStats();
    res.status(200).json({
      success: true,
      ...stats
    });
  } catch (err) {
    next(err);
  }
});

// City and pincode for a pair of coordinates, used to fill the donor sign-up form
app.get('/api/v1/geo/reverse', globalLimiter, async (req, res, next) => {
  const parsed = coordsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'lat and lng are required', code: 'VALIDATION_ERROR' });
    return;
  }
  try {
    const place = await reverseGeocode(parsed.data.lat, parsed.data.lng);
    res.status(200).json({ success: true, city: place?.city ?? '', pincode: place?.pincode ?? '' });
  } catch (err) {
    next(err);
  }
});

// Read-only snapshot of what the database holds, so visitors can watch records appear
app.get('/api/v1/live/overview', globalLimiter, async (_req, res, next) => {
  try {
    res.status(200).json({ success: true, ...(await getLiveOverview()) });
  } catch (err) {
    next(err);
  }
});

// Versioned API Routes with targeted rate limiters
app.use('/api/v1/auth', authLimiter, authRoutes);
app.use('/api/v1/donors', globalLimiter, donorRoutes);
app.use('/api/v1/requests', globalLimiter, requestRoutes);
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
