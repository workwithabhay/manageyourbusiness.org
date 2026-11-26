import { Router } from 'express';
import { AttendanceController } from './attendance.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { tenantStatusGuard } from '../../middleware/tenantStatusGuard';
import { subscriptionGuard } from '../../middleware/subscriptionGuard';
import { requireRoles } from '../../middleware/authorize';
import { TenantRole } from '../../shared/enums/roles.enum';

export const attendanceRoutes = Router();

// Base middleware for all attendance endpoints
attendanceRoutes.use(
  authenticate,
  resolveTenant,
  tenantStatusGuard,
  subscriptionGuard
);

// ==========================================
// Customer Self-Service Attendance Routes
// (Accessible by authenticated customers & staff)
// ==========================================

attendanceRoutes.post('/check-in', AttendanceController.checkIn);
attendanceRoutes.post('/check-out', AttendanceController.checkOut);
attendanceRoutes.get('/my-current', AttendanceController.getMyCurrent);
attendanceRoutes.get('/my-history', AttendanceController.getMyHistory);

// ==========================================
// QR Code Management (Staff Roles)
// ==========================================

attendanceRoutes.post(
  '/qr',
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  AttendanceController.createQr
);

attendanceRoutes.get(
  '/qr',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  AttendanceController.listQrs
);

attendanceRoutes.get(
  '/qr/:id',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  AttendanceController.getQrById
);

attendanceRoutes.post(
  '/qr/:id/rotate',
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  AttendanceController.rotateQr
);

attendanceRoutes.post(
  '/qr/:id/deactivate',
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  AttendanceController.deactivateQr
);

// ==========================================
// Live Attendance & Reporting (Staff Roles)
// ==========================================

attendanceRoutes.get(
  '/current',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  AttendanceController.getCurrentAttendance
);

attendanceRoutes.get(
  '/reports/summary',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.ACCOUNTANT
  ),
  AttendanceController.getReportsSummary
);

attendanceRoutes.get(
  '/',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  AttendanceController.listAttendance
);

attendanceRoutes.get(
  '/:id',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST,
    TenantRole.TRAINER,
    TenantRole.ACCOUNTANT
  ),
  AttendanceController.getAttendanceById
);

// ==========================================
// Manual Attendance Operations (Staff Roles)
// ==========================================

attendanceRoutes.post(
  '/manual',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  AttendanceController.createManualAttendance
);

attendanceRoutes.patch(
  '/:id/manual-close',
  requireMembership,
  requireRoles(
    TenantRole.OWNER,
    TenantRole.ADMIN,
    TenantRole.MANAGER,
    TenantRole.RECEPTIONIST
  ),
  AttendanceController.manualCloseSession
);

attendanceRoutes.patch(
  '/:id/correct',
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  AttendanceController.correctAttendance
);

attendanceRoutes.post(
  '/:id/void',
  requireMembership,
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER),
  AttendanceController.voidAttendance
);

