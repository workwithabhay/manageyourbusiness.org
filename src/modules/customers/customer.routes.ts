import { Router } from 'express';
import { CustomerController } from './customer.controller';
import { AttendanceController } from '../attendance/attendance.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const customerRoutes = Router();

// Enforce full multi-tenant auth and role security
customerRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// View customers: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
customerRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  CustomerController.listCustomers
);

customerRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  CustomerController.getCustomerById
);

// View customer attendance: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
customerRoutes.get(
  '/:id/attendance',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  AttendanceController.getCustomerAttendance
);

// Create and update customers: OWNER, ADMIN, MANAGER, RECEPTIONIST
customerRoutes.post(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  CustomerController.createCustomer
);

customerRoutes.put(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  CustomerController.updateCustomer
);

// Status update and archival: OWNER, ADMIN, MANAGER
customerRoutes.patch(
  '/:id/status',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  CustomerController.updateCustomerStatus
);

customerRoutes.delete(
  '/:id',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  CustomerController.archiveCustomer
);
