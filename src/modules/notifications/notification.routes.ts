import { Router } from 'express';
import { NotificationController } from './notification.controller';
import { authenticate } from '../../middleware/authenticate';
import { resolveTenant } from '../../middleware/resolveTenant';
import { requireMembership } from '../../middleware/requireMembership';
import { requireRoles } from '../../middleware/authorize';
import { validateRequest } from '../../middleware/validateRequest';
import { TenantRole } from '../../shared/enums/roles.enum';
import {
  listNotificationsQuerySchema,
  notificationIdParamsSchema,
  markAllReadBodySchema,
  updateNotificationPreferencesSchema,
  listDeliveriesQuerySchema
} from './notification.validation';

export const notificationRoutes = Router();

// All tenant notification routes require authenticated user with verified tenant membership.
// Intentionally omits subscriptionGuard so expired-trial/subscription owners still see alerts & renewal prompts.
notificationRoutes.use(authenticate, resolveTenant, requireMembership);

notificationRoutes.get(
  '/',
  validateRequest({ query: listNotificationsQuerySchema }),
  NotificationController.listNotifications
);

notificationRoutes.get('/unread-count', NotificationController.getUnreadCount);

notificationRoutes.get('/preferences', NotificationController.getPreferences);

notificationRoutes.patch(
  '/preferences',
  validateRequest({ body: updateNotificationPreferencesSchema }),
  NotificationController.updatePreferences
);

notificationRoutes.get(
  '/deliveries',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  validateRequest({ query: listDeliveriesQuerySchema }),
  NotificationController.listDeliveries
);

notificationRoutes.post(
  '/deliveries/:id/retry',
  requireRoles(TenantRole.OWNER, TenantRole.ADMIN),
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.retryDelivery
);

notificationRoutes.post(
  '/read-all',
  validateRequest({ body: markAllReadBodySchema }),
  NotificationController.markAllAsRead
);

notificationRoutes.patch(
  '/:id/read',
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.markAsRead
);

notificationRoutes.get(
  '/:id',
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.getNotificationById
);

notificationRoutes.delete(
  '/:id',
  validateRequest({ params: notificationIdParamsSchema }),
  NotificationController.dismissNotification
);

// Standalone alias router for /api/v1/notification-preferences
export const notificationPreferenceRoutes = Router();
notificationPreferenceRoutes.use(authenticate, resolveTenant, requireMembership);

notificationPreferenceRoutes.get('/', NotificationController.getPreferences);
notificationPreferenceRoutes.patch(
  '/',
  validateRequest({ body: updateNotificationPreferencesSchema }),
  NotificationController.updatePreferences
);

