import { Request, Response, NextFunction } from 'express';
import { SuperAdminService } from './superAdmin.service';
import { AuthService } from '../auth/auth.service';
import { ResponseUtil } from '../../shared/utils/response';
import { getCookieOptions } from '../../config/security';
import { env } from '../../config/env';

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
}
