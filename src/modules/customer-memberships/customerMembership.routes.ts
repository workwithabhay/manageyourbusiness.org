import { Router } from 'express';
import { CustomerMembershipController } from './customerMembership.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const customerMembershipRoutes = Router();

// Enforce full multi-tenant auth and role security
customerMembershipRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View memberships: All operational roles
customerMembershipRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  CustomerMembershipController.listMemberships
);

customerMembershipRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  CustomerMembershipController.getMembershipById
);

// Create membership: OWNER, ADMIN, MANAGER, RECEPTIONIST
customerMembershipRoutes.post(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  CustomerMembershipController.createMembership
);

// Renew membership: OWNER, ADMIN, MANAGER, RECEPTIONIST
customerMembershipRoutes.post(
  '/:id/renew',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  CustomerMembershipController.renewMembership
);

// Hold membership: OWNER, ADMIN, MANAGER
customerMembershipRoutes.post(
  '/:id/hold',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER
  ),
  CustomerMembershipController.holdMembership
);

// Reactivate membership: OWNER, ADMIN, MANAGER
customerMembershipRoutes.post(
  '/:id/reactivate',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER
  ),
  CustomerMembershipController.reactivateMembership
);

// Cancel membership: OWNER, ADMIN, MANAGER
customerMembershipRoutes.post(
  '/:id/cancel',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER
  ),
  CustomerMembershipController.cancelMembership
);

// Generate next recurring billing period invoice
customerMembershipRoutes.post(
  '/:id/billing-periods/next-invoice',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.ACCOUNTANT,
    TenantRole.RECEPTIONIST
  ),
  CustomerMembershipController.generateNextBillingInvoice
);

