import { Router } from 'express';
import { HealthController } from './health.controller';

const router = Router();

router.get('/', HealthController.getHealth);
router.get('/live', HealthController.getLive);
router.get('/ready', HealthController.getReady);

export const healthRoutes = router;

