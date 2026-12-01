import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { User, IUser } from '../models/User.js';
import { UserRole } from '../types/index.js';

export interface AuthContext {
  userId: string;
  role: UserRole;
  demo?: boolean;
  scenarioId?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: IUser;
  auth?: AuthContext;
}

export const DEMO_FORBIDDEN_MESSAGE =
  'Demo sessions cannot access production accounts or admin routes';

interface JwtAccessPayload {
  userId: string;
  role: UserRole;
  demo?: boolean;
  scenarioId?: string;
}

function buildAuthContext(user: IUser, decoded: JwtAccessPayload): AuthContext {
  const isDemo = decoded.demo === true || user.isDemo === true;
  const scenarioId = decoded.scenarioId ?? user.demoScenarioId;

  return {
    userId: String(user._id),
    role: user.role,
    ...(isDemo ? { demo: true } : {}),
    ...(scenarioId ? { scenarioId } : {})
  };
}

export function isDemoRequestUser(req: AuthenticatedRequest): boolean {
  return req.auth?.demo === true || req.user?.isDemo === true;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ success: false, error: 'Authentication token required' });
    return;
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as JwtAccessPayload;
    User.findById(decoded.userId)
      .then((user) => {
        if (!user || user.status === 'banned') {
          res.status(403).json({ success: false, error: 'User account inactive or banned' });
          return;
        }
        req.user = user;
        req.auth = buildAuthContext(user, decoded);
        next();
      })
      .catch(() => {
        res.status(500).json({ success: false, error: 'Internal auth error' });
      });
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired access token' });
  }
}

export function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, env.jwtAccessSecret) as JwtAccessPayload;
    User.findById(decoded.userId)
      .then((user) => {
        if (user && user.status !== 'banned') {
          req.user = user;
          req.auth = buildAuthContext(user, decoded);
        }
        next();
      })
      .catch(() => next());
  } catch {
    next();
  }
}

export function requireRealUser(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (isDemoRequestUser(req)) {
    res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE });
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (isDemoRequestUser(req)) {
      res.status(403).json({ success: false, error: DEMO_FORBIDDEN_MESSAGE });
      return;
    }
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ success: false, error: 'Insufficient permissions for this resource' });
      return;
    }
    next();
  };
}
