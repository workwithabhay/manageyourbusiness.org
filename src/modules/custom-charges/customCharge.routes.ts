import { Router } from 'express';
import { CustomChargeController } from './customCharge.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const customChargeRoutes = Router();

// Enforce full multi-tenant auth and role security
customChargeRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View charges: All operational roles
customChargeRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  CustomChargeController.listCharges
);

customChargeRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  CustomChargeController.getChargeById
);

// Create charge: OWNER, ADMIN
customChargeRoutes.post(
  '/',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  CustomChargeController.createCharge
);

// Update charge: OWNER, ADMIN
customChargeRoutes.put(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  CustomChargeController.updateCharge
);

// Assign custom charge to customer & generate invoice: OWNER, ADMIN, MANAGER, RECEPTIONIST
customChargeRoutes.post(
  '/assign',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  CustomChargeController.assignCharge
);

// Deactivate charge: OWNER, ADMIN
customChargeRoutes.delete(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  CustomChargeController.deactivateCharge
);

