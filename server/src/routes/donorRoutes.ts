import { Router } from 'express';
import {
  registerDonor,
  updateDonorProfile,
  deleteDonorData,
  listMyAlerts,
  declineAlert,
  registerDonorSchema,
  updateDonorSchema,
  deleteDonorSchema
} from '../controllers/donorController.js';
import { requireAuth, requireRealUser } from '../middlewares/auth.js';
import { validate } from '../middlewares/validate.js';

const router = Router();

router.post('/', requireAuth, validate(registerDonorSchema), registerDonor);
router.patch('/me', requireAuth, validate(updateDonorSchema), updateDonorProfile);
router.delete('/me', requireAuth, validate(deleteDonorSchema), deleteDonorData);
router.get('/me/alerts', requireAuth, requireRealUser, listMyAlerts);
router.post('/me/alerts/:requestId/decline', requireAuth, requireRealUser, declineAlert);

export default router;
