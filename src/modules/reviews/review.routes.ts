import { Router } from 'express';
import { ReviewController } from './review.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const reviewRoutes = Router();

// Base middleware for all staff review endpoints
reviewRoutes.use(
  authenticate,
  resolveTenant,
  tenantStatusGuard,
  subscriptionGuard,
  requireMembership
);

// ==========================================
// Review Analytics
// ==========================================
reviewRoutes.get(
  '/analytics',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.getAnalytics
);

// ==========================================
// Review QR Code Management (Staff Roles)
// ==========================================
reviewRoutes.post(
  '/qr',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.createQr
);

reviewRoutes.get(
  '/qr',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.listQrs
);

reviewRoutes.get(
  '/qr/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.getQrById
);

reviewRoutes.patch(
  '/qr/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.updateQr
);

reviewRoutes.post(
  '/qr/:id/rotate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.rotateQr
);

reviewRoutes.post(
  '/qr/:id/deactivate',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.deactivateQr
);

// ==========================================
// Customer Feedback & Service Recovery Management
// ==========================================
reviewRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.listFeedback
);

reviewRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.getFeedbackById
);

reviewRoutes.patch(
  '/:id/status',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  ReviewController.updateFeedbackStatus
);

reviewRoutes.post(
  '/:id/notes',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.addInternalNote
);

reviewRoutes.get(
  '/:id/notes',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  ReviewController.getInternalNotes
);

