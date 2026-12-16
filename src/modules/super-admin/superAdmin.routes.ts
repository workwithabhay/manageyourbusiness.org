import { Router } from 'express';
import { SuperAdminController } from './superAdmin.controller';
import { superAdminRateLimiter, superAdminApiRateLimiter, refreshRateLimiter } from '../../middleware/rateLimiter';
import { validateRequest } from '../../middleware/validateRequest';
import { authenticate } from '../../middleware/authenticate';
import { requireSuperAdmin } from '../../middleware/authorize';
import { NotificationController } from '../notifications/notification.controller';
import {
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
  markAllReadBodySchema,
  listDeliveriesQuerySchema
} from '../notifications/notification.validation';
import {
  superAdminLoginSchema,
  superAdminVerifyOtpSchema,
  suspendTenantSchema,
  reactivateTenantSchema,
  adjustSubscriptionSchema,
  listBusinessesQuerySchema,
  platformAnalyticsQuerySchema,
  listAuditLogsQuerySchema,
  revokeSessionSchema,
  listSubscriptionsQuerySchema,
  listPaymentsQuerySchema
} from './superAdmin.validation';

const router = Router();

// ============================================================================
// 1. Super Admin Authentication (Public with strict brute-force rate limiter)
// ============================================================================
router.post(
  '/auth/login',
  superAdminRateLimiter,
  validateRequest({ body: superAdminLoginSchema }),
  SuperAdminController.requestLogin
);

router.post(
  '/auth/verify-otp',
  superAdminRateLimiter,
  validateRequest({ body: superAdminVerifyOtpSchema }),
  SuperAdminController.verifyOtp
);

router.post('/auth/refresh', refreshRateLimiter, SuperAdminController.refreshToken);

// ============================================================================
// 2. Authenticated Super Admin Session Management
// ============================================================================
router.post('/auth/logout', authenticate, requireSuperAdmin, SuperAdminController.logout);
router.get('/auth/me', authenticate, requireSuperAdmin, SuperAdminController.getMe);
router.get(
  '/auth/sessions',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.listSessions
);
router.post(
  '/auth/sessions/:sessionId/revoke',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: revokeSessionSchema.omit({ sessionId: true }).optional() }),
  SuperAdminController.revokeSession
);

// ============================================================================
// 3. Platform Dashboard & Analytics
// ============================================================================
router.get(
  '/dashboard/overview',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getDashboardOverview
);

router.get(
  '/analytics',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: platformAnalyticsQuerySchema }),
  SuperAdminController.getPlatformAnalytics
);

// ============================================================================
// 4. Business Management & Platform Controls (/businesses and /tenants aliases)
// ============================================================================
router.get(
  '/businesses',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listBusinessesQuerySchema }),
  SuperAdminController.listBusinesses
);

router.get(
  '/businesses/:tenantId',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getBusinessDetail
);

router.post(
  '/businesses/:tenantId/suspend',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: suspendTenantSchema }),
  SuperAdminController.suspendTenant
);

router.post(
  '/businesses/:tenantId/reactivate',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: reactivateTenantSchema }),
  SuperAdminController.reactivateTenant
);

router.get(
  '/businesses/:tenantId/subscription',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getTenantSubscription
);

router.put(
  '/businesses/:tenantId/subscription',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: adjustSubscriptionSchema }),
  SuperAdminController.adjustTenantSubscription
);

// Backward-compatible /tenants endpoints
router.get(
  '/tenants',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listBusinessesQuerySchema }),
  SuperAdminController.listBusinesses
);

router.get(
  '/tenants/:tenantId',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getBusinessDetail
);

router.post(
  '/tenants/:tenantId/suspend',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: suspendTenantSchema }),
  SuperAdminController.suspendTenant
);

router.post(
  '/tenants/:tenantId/reactivate',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: reactivateTenantSchema }),
  SuperAdminController.reactivateTenant
);

router.get(
  '/tenants/:tenantId/subscription',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getTenantSubscription
);

router.put(
  '/tenants/:tenantId/subscription',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: adjustSubscriptionSchema }),
  SuperAdminController.adjustTenantSubscription
);

// ============================================================================
// 4B. Platform Subscriptions & Revenue Overview
// ============================================================================
router.get(
  '/subscriptions',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listSubscriptionsQuerySchema }),
  SuperAdminController.listSubscriptions
);

router.get(
  '/subscriptions/:tenantId/history',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getSubscriptionHistory
);

router.get(
  '/payments/overview',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listPaymentsQuerySchema }),
  SuperAdminController.getPaymentsOverview
);

// ============================================================================
// 5. Platform Audit Logs
// ============================================================================
router.get(
  '/audit-logs',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listAuditLogsQuerySchema }),
  SuperAdminController.listAuditLogs
);

// ============================================================================
// 6. Operational Health Metrics
// ============================================================================
router.get(
  '/health/metrics',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  SuperAdminController.getHealthMetrics
);

// ============================================================================
// 7. Super Admin Platform Notifications (Strictly isolated from tenant inboxes)
// ============================================================================
router.get(
  '/notifications',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listNotificationsQuerySchema }),
  NotificationController.listSuperAdminNotifications
);

router.get(
  '/notifications/unread-count',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  NotificationController.getSuperAdminUnreadCount
);

router.post(
  '/notifications/read-all',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ body: markAllReadBodySchema }),
  NotificationController.markSuperAdminAllAsRead
);

router.patch(
  '/notifications/:id/read',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.markSuperAdminAsRead
);

router.delete(
  '/notifications/:id',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.dismissSuperAdminNotification
);

router.get(
  '/notifications/deliveries',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ query: listDeliveriesQuerySchema }),
  NotificationController.listDeliveries
);

router.post(
  '/notifications/deliveries/:id/retry',
  authenticate,
  requireSuperAdmin,
  superAdminApiRateLimiter,
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.retryDelivery
);

export const superAdminRoutes = router;
