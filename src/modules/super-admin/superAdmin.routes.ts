import { Router } from 'express';
import { SuperAdminController } from './superAdmin.controller';
import { superAdminRateLimiter } from '../../middleware/rateLimiter';
import { validateRequest } from '../../middleware/validateRequest';
import { authenticate } from '../../middleware/authenticate';
import { requireSuperAdmin } from '../../middleware/authorize';
import {
  superAdminLoginSchema,
  superAdminVerifyOtpSchema,
  suspendTenantSchema
} from './superAdmin.validation';

const router = Router();

// Super Admin Authentication
router.post(
  '/auth/login',
  superAdminRateLimiter,
  validateRequest({ body: superAdminLoginSchema }),
  SuperAdminController.requestLogin
);

router.post(
  '/auth/verify-otp',
  superAdminRateLimiter,
  validateRequest({ body: superAdminVerifyOtpSchema }),
  SuperAdminController.verifyOtp
);

router.post('/auth/refresh', superAdminRateLimiter, SuperAdminController.refreshToken);
router.post('/auth/logout', authenticate, requireSuperAdmin, SuperAdminController.logout);
router.get('/auth/me', authenticate, requireSuperAdmin, SuperAdminController.getMe);

// Platform Tenant Governance
router.post(
  '/tenants/:tenantId/suspend',
  authenticate,
  requireSuperAdmin,
  validateRequest({ body: suspendTenantSchema }),
  SuperAdminController.suspendTenant
);

router.post(
  '/tenants/:tenantId/reactivate',
  authenticate,
  requireSuperAdmin,
  SuperAdminController.reactivateTenant
);

export const superAdminRoutes = router;

