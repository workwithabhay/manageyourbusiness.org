import { Router } from 'express';
import { PaymentController } from './payment.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const paymentRoutes = Router();

// Public Webhook route: Signature verified with HMAC SHA256 of raw body
paymentRoutes.post('/webhook', PaymentController.handleWebhook);

// Protected tenant-scoped routes
paymentRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// Analytics & Dashboard: OWNER, ADMIN, ACCOUNTANT
paymentRoutes.get(
  '/analytics',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.ACCOUNTANT),
  PaymentController.getAnalytics
);

// Trigger Reminder Job: OWNER, ADMIN
paymentRoutes.post(
  '/reminders/run',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  PaymentController.triggerReminders
);

// Record manual payment: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
paymentRoutes.post(
  '/manual',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  PaymentController.recordManualPayment
);

// Gateway order creation: Staff or Customer
paymentRoutes.post(
  '/order',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT,
    TenantRole.CUSTOMER
  ),
  PaymentController.createGatewayOrder
);

// Gateway payment verification: Staff or Customer
paymentRoutes.post(
  '/verify',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT,
    TenantRole.CUSTOMER
  ),
  PaymentController.verifyGatewayPayment
);

// List payments: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
paymentRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  PaymentController.listPayments
);

// Get payment by ID
paymentRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT,
    TenantRole.CUSTOMER
  ),
  PaymentController.getPaymentById
);

// Get receipt for payment
paymentRoutes.get(
  '/:id/receipt',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT,
    TenantRole.CUSTOMER
  ),
  PaymentController.getReceiptByPaymentId
);

// Cancel receipt: OWNER, ADMIN, ACCOUNTANT
paymentRoutes.post(
  '/receipts/:id/cancel',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.ACCOUNTANT),
  PaymentController.cancelReceipt
);

// Process refund: OWNER, ADMIN, ACCOUNTANT
paymentRoutes.post(
  '/:id/refund',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.ACCOUNTANT),
  PaymentController.processRefund
);

