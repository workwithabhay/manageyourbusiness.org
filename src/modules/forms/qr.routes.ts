import { Router } from 'express';
import { QrController } from './qr.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const qrRoutes = Router();

// Enforce full multi-tenant auth and role security
qrRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View QR: OWNER, ADMIN, MANAGER, RECEPTIONIST
qrRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  QrController.getRegistrationQr
);

// Rotate QR Token: OWNER, ADMIN only
qrRoutes.post(
  '/rotate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  QrController.rotateQrToken
);
