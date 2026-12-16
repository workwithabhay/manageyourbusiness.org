import { Router } from 'express';
import { ManualUpiController } from './manualUpi.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const paymentProofRoutes = Router();

paymentProofRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

paymentProofRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.listPaymentProofs
);

paymentProofRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.getPaymentProofById
);

paymentProofRoutes.get(
  '/:id/screenshot',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  ManualUpiController.getPaymentProofScreenshot
);

paymentProofRoutes.post(
  '/:id/approve',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT),
  ManualUpiController.approvePaymentProof
);

paymentProofRoutes.post(
  '/:id/reject',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT),
  ManualUpiController.rejectPaymentProof
);

paymentProofRoutes.post(
  '/:id/under-review',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT),
  ManualUpiController.markPaymentProofUnderReview
);

