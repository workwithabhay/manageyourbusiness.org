import { Router } from 'express';
import { MembershipPlanController } from './membershipPlan.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const membershipPlanRoutes = Router();

// Enforce full multi-tenant auth and role security
membershipPlanRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View plans: All operational roles
membershipPlanRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  MembershipPlanController.listPlans
);

membershipPlanRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  MembershipPlanController.getPlanById
);

// Create plan: OWNER, ADMIN
membershipPlanRoutes.post(
  '/',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  MembershipPlanController.createPlan
);

// Update plan: OWNER, ADMIN
membershipPlanRoutes.put(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  MembershipPlanController.updatePlan
);

// Update plan status: OWNER, ADMIN
membershipPlanRoutes.patch(
  '/:id/status',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  MembershipPlanController.updatePlanStatus
);

// Archive plan: OWNER, ADMIN
membershipPlanRoutes.delete(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  MembershipPlanController.archivePlan
);

