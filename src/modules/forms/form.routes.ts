import { Router } from 'express';
import { FormController } from './form.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const formRoutes = Router();

// Enforce full multi-tenant auth and role security
formRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View forms: OWNER, ADMIN, MANAGER
formRoutes.get(
  '/active',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  FormController.getActiveForm
);

formRoutes.get(
  '/',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  FormController.listForms
);

formRoutes.get(
  '/:id/versions/:version',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  FormController.getFormVersion
);

formRoutes.get(
  '/:id/versions',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  FormController.getFormVersions
);

formRoutes.get(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  FormController.getFormById
);

// Manage / Publish / Activate forms: OWNER, ADMIN only
formRoutes.post(
  '/',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.createForm
);

formRoutes.put(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.updateForm
);

formRoutes.post(
  '/:id/publish',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.publishForm
);

formRoutes.post(
  '/:id/activate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.activateForm
);

formRoutes.post(
  '/:id/deactivate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.deactivateForm
);

formRoutes.delete(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  FormController.archiveForm
);
