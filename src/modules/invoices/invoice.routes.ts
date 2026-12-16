import { Router } from 'express';
import { InvoiceController } from './invoice.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const invoiceRoutes = Router();

// Enforce full multi-tenant auth and role security
invoiceRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View invoices: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
invoiceRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  InvoiceController.listInvoices
);

invoiceRoutes.get(
  '/customer/:customerId/summary',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  InvoiceController.getCustomerBillingSummary
);

invoiceRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  InvoiceController.getInvoiceById
);

// HTML / Document rendering for print / download
invoiceRoutes.get(
  '/:id/render',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  InvoiceController.renderInvoiceHtml
);

// Void invoice: OWNER, ADMIN, ACCOUNTANT
invoiceRoutes.post(
  '/:id/void',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.ACCOUNTANT),
  InvoiceController.voidInvoice
);

