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
import { getPublicStats } from './services/stats/statsService.js';
import { z } from 'zod';
import { FacilitiesUnavailableError, findNearbyFacilities } from './services/facilities/overpass.js';
import { reverseGeocode } from './services/geo/reverseGeocode.js';
import { getLiveOverview } from './services/live/liveOverview.js';

const facilitiesQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(1).max(25).optional()
});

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

// Real nearby hospitals and blood donation points from OpenStreetMap
app.get('/api/v1/facilities/nearby', globalLimiter, async (req, res, next) => {
  const parsed = facilitiesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'lat and lng are required', code: 'VALIDATION_ERROR' });
    return;
  }
  try {
    const { lat, lng, radiusKm } = parsed.data;
    const facilities = await findNearbyFacilities(lat, lng, radiusKm);
    res.status(200).json({ success: true, source: 'OpenStreetMap', facilities });
  } catch (err) {
    if (err instanceof FacilitiesUnavailableError) {
      res.status(503).json({ success: false, error: err.message, code: 'FACILITIES_UNAVAILABLE' });
      return;
    }
    next(err);
  }
});

// City and pincode for a pair of coordinates, used to fill the donor sign-up form
app.get('/api/v1/geo/reverse', globalLimiter, async (req, res, next) => {
  const parsed = facilitiesQuerySchema.pick({ lat: true, lng: true }).safeParse(req.query);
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
