import { NextFunction, Request, Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/auth.js';
import {
  DemoServiceError,
  createDemoSession,
  getDemoScenarioState,
  startDemoScenario,
  verifyDemoScenarioChain
} from '../services/demo/demoService.js';

function assertScenarioOwnership(req: AuthenticatedRequest, res: Response): string | null {
  const scenarioId = String(req.params.id || '').trim();
  if (
    !scenarioId ||
    !req.user ||
    req.user.isDemo !== true ||
    req.auth?.demo !== true ||
    req.auth?.scenarioId !== scenarioId
  ) {
    res.status(403).json({
      success: false,
      error: 'Forbidden: valid demo scenario session required'
    });
    return null;
  }
  return scenarioId;
}

function handleDemoError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof DemoServiceError) {
    res.status(err.statusCode).json({
      success: false,
      error: err.message,
      code: err.code
    });
    return;
  }
  next(err);
}

export async function createSession(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const session = await createDemoSession();
    res.status(201).json({
      success: true,
      ...session
    });
  } catch (err) {
    handleDemoError(err, res, next);
  }
}

export async function startScenario(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const scenarioId = assertScenarioOwnership(req, res);
  if (!scenarioId) return;

  try {
    const request = await startDemoScenario({
      scenarioId,
      userId: String(req.user!._id),
      scenarioKey: req.body?.scenario
    });

    res.status(201).json({
      success: true,
      request: {
        id: String(request._id),
        _id: String(request._id),
        code: request.code,
        patient: request.patient,
        compatibleGroups: request.compatibleGroups,
        unitsNeeded: request.unitsNeeded,
        unitsConfirmed: request.unitsConfirmed,
        hospital: request.hospital,
        urgency: request.urgency,
        state: request.state,
        currentWave: request.currentWave,
        radiusKm: request.radiusKm,
        isDemo: true,
        demoScenarioId: request.demoScenarioId,
        expiresAt: request.expiresAt
      }
    });
  } catch (err) {
    handleDemoError(err, res, next);
  }
}

export async function getScenarioState(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const scenarioId = assertScenarioOwnership(req, res);
  if (!scenarioId) return;

  try {
    const state = await getDemoScenarioState(scenarioId);
    res.status(200).json({
      success: true,
      ...state
    });
  } catch (err) {
    handleDemoError(err, res, next);
  }
}

export async function verifyScenarioAudit(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const scenarioId = assertScenarioOwnership(req, res);
  if (!scenarioId) return;

  try {
    const verification = await verifyDemoScenarioChain(scenarioId);
    res.status(200).json({
      success: true,
      ...verification
    });
  } catch (err) {
    handleDemoError(err, res, next);
  }
}
