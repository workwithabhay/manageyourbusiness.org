import { Router } from 'express';
import { TenantController } from './tenant.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validateRequest';
import { updateBusinessProfileSchema } from './tenant.validation';
import { TenantRole } from '../../shared/enums/roles.enum';

const router = Router();

// Base middleware for all business routes:
// 1. authenticate: validates user and session
// 2. resolveTenant: establishes authorized tenant
// 3. requireMembership: verifies current active membership & role
router.use(authenticate, resolveTenant, requireMembership);

// Context: Accessible even when suspended or expired so client can display account status & renewal/support options
router.get('/context', TenantController.getContext);

// Profile retrieval: Protected by tenantStatusGuard
router.get('/profile', tenantStatusGuard, TenantController.getProfile);

// Profile update: Operational modification requires active tenant status, active subscription, and Owner/Admin role
router.patch(
  '/profile',
  tenantStatusGuard,
  subscriptionGuard,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  validateRequest({ body: updateBusinessProfileSchema }),
  TenantController.updateProfile
);

export const tenantRoutes = router;

