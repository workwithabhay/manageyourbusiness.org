import { Router } from 'express';
import { MeterReadingController } from './meterReading.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const meterReadingRoutes = Router();

meterReadingRoutes.use(
  authenticate,
  resolveTenant,
  requireMembership,
  tenantStatusGuard,
  subscriptionGuard
);

// Record meter reading: OWNER, ADMIN, MANAGER, RECEPTIONIST
meterReadingRoutes.post(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  MeterReadingController.recordReading
);

// List meter readings: OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT
meterReadingRoutes.get(
  '/',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  MeterReadingController.listReadings
);

// Get meter reading by ID
meterReadingRoutes.get(
  '/:id',
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.ACCOUNTANT
  ),
  MeterReadingController.getReadingById
);

// Confirm meter reading: OWNER, ADMIN, MANAGER
meterReadingRoutes.post(
  '/:id/confirm',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  MeterReadingController.confirmReading
);

// Generate invoice for meter reading: OWNER, ADMIN, ACCOUNTANT
meterReadingRoutes.post(
  '/:id/invoice',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.ACCOUNTANT),
  MeterReadingController.generateInvoice
);

