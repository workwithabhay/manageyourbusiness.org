import { Request, Response, NextFunction } from 'express';
import { NotificationService, NotificationActorContext } from './notification.service';
import { ResponseUtil } from '../../shared/utils/response';
import { PlatformRole } from '../../shared/enums/roles.enum';

function buildActor(req: Request, forceSuperAdmin = false): NotificationActorContext {
  const isSuperAdmin =
    forceSuperAdmin ||
    (req.user?.platformRole === PlatformRole.SUPER_ADMIN &&
      req.role === PlatformRole.SUPER_ADMIN);

  return {
    userId: req.user!._id,
    tenantId: isSuperAdmin ? null : req.tenantId || null,
    role: req.role,
    isSuperAdmin,
    userEmail: req.user?.email
  };
}

export class NotificationController {
  public static async listNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const result = await NotificationService.listNotifications(actor, req.query as any);
      ResponseUtil.success(res, result, 'Notifications fetched successfully', 200, {
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getUnreadCount(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const unreadCount = await NotificationService.getUnreadCount(actor);
      ResponseUtil.success(res, { unreadCount }, 'Unread notification count fetched successfully');
    } catch (error) {
      next(error);
    }
  }

  public static async getNotificationById(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const notification = await NotificationService.getNotificationById(
        req.params.id as string,
        actor
      );
      ResponseUtil.success(res, { notification }, 'Notification fetched successfully');
    } catch (error) {
      next(error);
    }
  }

  public static async markAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const notification = await NotificationService.markAsRead(
        req.params.id as string,
        actor
      );
      ResponseUtil.success(res, { notification }, 'Notification marked as read');
    } catch (error) {
      next(error);
    }
  }

  public static async markAllAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const result = await NotificationService.markAllAsRead(actor, req.body);
      ResponseUtil.success(res, result, 'Notifications marked as read');
    } catch (error) {
      next(error);
    }
  }

  public static async dismissNotification(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const result = await NotificationService.dismissNotification(
        req.params.id as string,
        actor
      );
      ResponseUtil.success(res, result, 'Notification dismissed');
    } catch (error) {
      next(error);
    }
  }

  public static async getPreferences(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const preferences = await NotificationService.getPreferencesForActor(actor);
      ResponseUtil.success(res, preferences, 'Notification preferences fetched successfully');
    } catch (error) {
      next(error);
    }
  }

  public static async updatePreferences(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const preferences = await NotificationService.updatePreferences(actor, req.body);
      ResponseUtil.success(res, preferences, 'Notification preferences updated successfully');
    } catch (error) {
      next(error);
    }
  }

  public static async listDeliveries(req: Request, res: Response, next: NextFunction) {
    try {
      const isSuperAdmin =
        req.user?.platformRole === PlatformRole.SUPER_ADMIN &&
        req.role === PlatformRole.SUPER_ADMIN;
      const result = await NotificationService.listDeliveries(
        isSuperAdmin ? null : req.tenantId || null,
        {
          ...(req.query as any),
          isSuperAdmin
        }
      );
      ResponseUtil.success(res, result, 'Notification deliveries fetched successfully', 200, {
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  }

  public static async retryDelivery(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req);
      const delivery = await NotificationService.retryDeliveryById(
        req.params.id as string,
        actor
      );
      ResponseUtil.success(res, { delivery }, 'Notification delivery retried');
    } catch (error) {
      next(error);
    }
  }

  // Super Admin dedicated controllers
  public static async listSuperAdminNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req, true);
      const result = await NotificationService.listNotifications(actor, req.query as any);
      ResponseUtil.success(res, result, 'Platform notifications fetched successfully', 200, {
        pagination: result.pagination
      });
    } catch (error) {
      next(error);
    }
  }

  public static async getSuperAdminUnreadCount(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req, true);
      const unreadCount = await NotificationService.getUnreadCount(actor);
      ResponseUtil.success(res, { unreadCount }, 'Platform unread notification count fetched');
    } catch (error) {
      next(error);
    }
  }

  public static async markSuperAdminAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req, true);
      const notification = await NotificationService.markAsRead(req.params.id as string, actor);
      ResponseUtil.success(res, { notification }, 'Platform notification marked as read');
    } catch (error) {
      next(error);
    }
  }

  public static async markSuperAdminAllAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req, true);
      const result = await NotificationService.markAllAsRead(actor, req.body);
      ResponseUtil.success(res, result, 'Platform notifications marked as read');
    } catch (error) {
      next(error);
    }
  }

  public static async dismissSuperAdminNotification(req: Request, res: Response, next: NextFunction) {
    try {
      const actor = buildActor(req, true);
      const result = await NotificationService.dismissNotification(req.params.id as string, actor);
      ResponseUtil.success(res, result, 'Platform notification dismissed');
    } catch (error) {
      next(error);
    }
  }
}

