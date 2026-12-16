import { Request, Response, NextFunction } from 'express';
import { SuperAdminService } from './superAdmin.service';
import { SuperAdminDashboardService } from './superAdminDashboard.service';
import { AuthService } from '../auth/auth.service';
import { ResponseUtil } from '../../shared/utils/response';
import { getCookieOptions } from '../../config/security';
import { env } from '../../config/env';
import { MetricsService } from '../../observability/metrics';
import { DatabaseConnection } from '../../config/database';
import {
  platformAnalyticsQuerySchema,
  listBusinessesQuerySchema,
  listAuditLogsQuerySchema,
  listSubscriptionsQuerySchema,
  listPaymentsQuerySchema
} from './superAdmin.validation';

export class SuperAdminController {
  public static async requestLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email } = req.body;
      const result = await SuperAdminService.requestLoginOtp(email, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, null, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async verifyOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, otp } = req.body;
      const result = await SuperAdminService.verifyLoginOtp(email, otp, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });

      const cookieMaxAge = env.SESSION_MAX_LIFETIME_HOURS * 60 * 60 * 1000;
      res.cookie('refreshToken', result.refreshToken, getCookieOptions(cookieMaxAge));

      ResponseUtil.success(
        res,
        {
          user: result.user,
          role: result.role,
          accessToken: result.accessToken,
          session: result.session
        },
        'Super Admin authentication successful',
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public static async refreshToken(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const token = req.cookies?.refreshToken || req.body?.refreshToken;
      const result = await AuthService.refreshToken(token, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });

      const remainingMs = Math.max(0, new Date(result.session.expiresAt).getTime() - Date.now());
      res.cookie('refreshToken', result.refreshToken, getCookieOptions(remainingMs));

      ResponseUtil.success(
        res,
        {
          accessToken: result.accessToken,
          session: result.session
        },
        'Token refreshed successfully',
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public static async logout(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (req.session) {
        await AuthService.logout(req.session._id, {
          userId: req.user?._id.toString(),
          requestId: res.locals.requestId,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        });
      }
      res.clearCookie('refreshToken', getCookieOptions(0));
      ResponseUtil.success(res, null, 'Super Admin logged out successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getMe(req: Request, res: Response): Promise<void> {
    const sessionRemainingSeconds = req.session
      ? Math.max(0, Math.floor((new Date(req.session.expiresAt).getTime() - Date.now()) / 1000))
      : 0;

    ResponseUtil.success(
      res,
      {
        user: {
          id: req.user?._id,
          name: req.user?.name,
          email: req.user?.email,
          platformRole: req.user?.platformRole
        },
        session: {
          id: req.session?._id,
          expiresAt: req.session?.expiresAt,
          remainingSeconds: sessionRemainingSeconds
        }
      },
      'Super Admin profile retrieved',
      200
    );
  }

  public static async revokeSession(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const sessionId = String(req.params.sessionId || req.body.sessionId);
      const reason = req.body.reason || 'Administrative revocation';
      const result = await SuperAdminService.revokeSession(
        sessionId,
        req.user!._id.toString(),
        reason,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      ResponseUtil.success(res, result, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getDashboardOverview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const data = await SuperAdminDashboardService.getDashboardOverview();
      ResponseUtil.success(res, data, 'Platform dashboard overview retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getPlatformAnalytics(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = platformAnalyticsQuerySchema.parse(req.query);
      const data = await SuperAdminDashboardService.getPlatformAnalytics(query);
      ResponseUtil.success(res, data, 'Platform analytics retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async listBusinesses(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = listBusinessesQuerySchema.parse(req.query);
      const result = await SuperAdminService.listBusinesses(query);
      ResponseUtil.success(res, result, 'Businesses retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getBusinessDetail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const result = await SuperAdminService.getBusinessDetail(tenantId);
      ResponseUtil.success(res, result, 'Business details retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async suspendTenant(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const { reason } = req.body;
      const result = await SuperAdminService.suspendTenant(tenantId, reason, {
        id: req.user!._id.toString(),
        email: req.user!.email,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, result, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async reactivateTenant(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const result = await SuperAdminService.reactivateTenant(tenantId, {
        id: req.user!._id.toString(),
        email: req.user!.email,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, result, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getTenantSubscription(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const result = await SuperAdminService.getTenantSubscription(tenantId);
      ResponseUtil.success(res, result, 'Tenant subscription retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async adjustTenantSubscription(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const result = await SuperAdminService.adjustTenantSubscription(tenantId, req.body, {
        id: req.user!._id.toString(),
        email: req.user!.email,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, result, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async listAuditLogs(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = listAuditLogsQuerySchema.parse(req.query);
      const result = await SuperAdminService.listAuditLogs(query);
      ResponseUtil.success(res, result, 'Platform audit logs retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getHealthMetrics(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const isDbConnected = DatabaseConnection.isReady();
      const metrics = MetricsService.getMetrics();
      const memory = process.memoryUsage();

      ResponseUtil.success(
        res,
        {
          status: isDbConnected ? 'HEALTHY' : 'DEGRADED',
          database: {
            status: isDbConnected ? 'CONNECTED' : 'DISCONNECTED',
            readyState: isDbConnected ? 1 : 0
          },
          uptimeSeconds: Math.floor(process.uptime()),
          memory: {
            rssMb: Math.round(memory.rss / (1024 * 1024)),
            heapTotalMb: Math.round(memory.heapTotal / (1024 * 1024)),
            heapUsedMb: Math.round(memory.heapUsed / (1024 * 1024))
          },
          trafficMetrics: metrics,
          timestamp: new Date().toISOString()
        },
        'Platform health metrics retrieved successfully',
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public static async listSessions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const sessions = await SuperAdminService.listAdminSessions(req.user!._id.toString());
      ResponseUtil.success(res, sessions, 'Super Admin sessions retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async listSubscriptions(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = listSubscriptionsQuerySchema.parse(req.query);
      const result = await SuperAdminService.listSubscriptions(query);
      ResponseUtil.success(res, result, 'Subscriptions retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getSubscriptionHistory(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tenantId = String(req.params.tenantId);
      const events = await SuperAdminService.getSubscriptionHistory(tenantId);
      ResponseUtil.success(res, events, 'Subscription history retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getPaymentsOverview(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const query = listPaymentsQuerySchema.parse(req.query);
      const result = await SuperAdminService.getPaymentsOverview(query);
      ResponseUtil.success(res, result, 'Payments overview retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }
}
