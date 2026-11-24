import { Router } from 'express';
import { SubscriptionController } from './subscription.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validateRequest';
import { TenantRole } from '../../shared/enums/roles.enum';
import { z } from 'zod';

const router = Router();

// Public / Authenticated plans listing
router.get('/plans', SubscriptionController.getPlans);

// Authenticated & Tenant-scoped endpoints (accessible even when expired/suspended for renewal)
router.get('/current', authenticate, resolveTenant, requireMembership, SubscriptionController.getCurrentSubscription);
router.get('/history', authenticate, resolveTenant, requireMembership, SubscriptionController.getHistory);

// Checkout intent (accessible to Owner/Admin even when expired to facilitate plan renewal)
router.post(
  '/checkout-intent',
  authenticate,
  resolveTenant,
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  validateRequest({
    body: z.object({
      planId: z.string().min(1, 'planId is required')
    })
  }),
  SubscriptionController.createCheckoutIntent
);

export const subscriptionRoutes = router;

