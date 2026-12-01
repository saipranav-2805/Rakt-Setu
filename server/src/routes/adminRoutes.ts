import { Router } from 'express';
import {
  getFlaggedRequests,
  banUser,
  adminRequestsQuerySchema,
  banUserParamSchema,
  banUserSchema
} from '../controllers/adminController.js';
import { requireAuth, requireRole } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';

const router = Router();

router.get(
  '/requests',
  requireAuth,
  requireRole('admin'),
  validate(adminRequestsQuerySchema, 'query'),
  getFlaggedRequests
);
router.post(
  '/users/:id/ban',
  requireAuth,
  requireRole('admin'),
  validate(banUserParamSchema, 'params'),
  validate(banUserSchema),
  banUser
);

export default router;
