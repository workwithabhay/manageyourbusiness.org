import { Router } from 'express';
import { ManualUpiController } from './manualUpi.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';
import { parseMultipartImageMiddleware } from '../../shared/upload/multipartImageParser';

export const paymentMethodRoutes = Router();

paymentMethodRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

paymentMethodRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.listPaymentMethods
);

paymentMethodRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.getPaymentMethodById
);

paymentMethodRoutes.get(
  '/:id/static-qr',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.getMethodStaticQrImage
);

paymentMethodRoutes.post(
  '/',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ManualUpiController.createPaymentMethod
);

paymentMethodRoutes.patch(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ManualUpiController.updatePaymentMethod
);

paymentMethodRoutes.post(
  '/:id/qr-image',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  parseMultipartImageMiddleware({
    fieldNames: ['qrImage', 'file', 'image', 'screenshot'],
    required: true
  }),
  ManualUpiController.uploadMethodStaticQr
);

paymentMethodRoutes.post(
  '/:id/deactivate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ManualUpiController.deactivatePaymentMethod
);

