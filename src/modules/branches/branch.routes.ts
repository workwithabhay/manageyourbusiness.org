import { Router } from 'express';
import { BranchController } from './branch.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const branchRoutes = Router();

branchRoutes.use(authenticate, resolveTenant, requireMembership, tenantStatusGuard);

branchRoutes.get('/', BranchController.listBranches);
branchRoutes.get('/:id', BranchController.getBranchById);

branchRoutes.patch(
  '/:id/geofence',
  subscriptionGuard,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  BranchController.updateGeofence
);

