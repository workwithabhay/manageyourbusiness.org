import { Request, Response, NextFunction } from 'express';
import { AuthService } from './auth.service';
import { ResponseUtil } from '../../shared/utils/response';
import { getCookieOptions } from '../../config/security';
import { env } from '../../config/env';

export class AuthController {
  public static async register(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const result = await AuthService.register(req.body, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, result, result.message, 201);
    } catch (error) {
      next(error);
    }
  }

  public static async verifyEmail(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifyEmail(email, otp, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });

      // Set rotating refresh token cookie
      const cookieMaxAge = env.SESSION_MAX_LIFETIME_HOURS * 60 * 60 * 1000;
      res.cookie('refreshToken', result.refreshToken, getCookieOptions(cookieMaxAge));

      ResponseUtil.success(
        res,
        {
          user: result.user,
          tenant: result.tenant,
          role: result.role,
          accessToken: result.accessToken,
          session: result.session
        },
        'Email verified successfully and business onboarding completed',
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public static async requestLoginOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email } = req.body;
      const result = await AuthService.requestLoginOtp(email, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, null, result.message, 200);
    } catch (error) {
      next(error);
    }
  }

  public static async verifyLoginOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, otp } = req.body;
      const result = await AuthService.verifyLoginOtp(email, otp, {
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
          tenant: result.tenant,
          role: result.role,
          accessToken: result.accessToken,
          session: result.session
        },
        'Login successful',
        200
      );
    } catch (error) {
      next(error);
    }
  }

  public static async resendOtp(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { email, purpose } = req.body;
      const result = await AuthService.resendOtp(email, purpose, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, null, result.message, 200);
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

      // Update cookie with rotated token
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
      ResponseUtil.success(res, null, 'Logged out successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async logoutAll(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      if (req.user) {
        await AuthService.logoutAll(req.user._id, {
          requestId: res.locals.requestId,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        });
      }
      res.clearCookie('refreshToken', getCookieOptions(0));
      ResponseUtil.success(res, null, 'Logged out from all devices successfully', 200);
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
          phone: req.user?.phone,
          status: req.user?.status,
          platformRole: req.user?.platformRole
        },
        tenantId: req.tenantId,
        role: req.role,
        session: {
          id: req.session?._id,
          expiresAt: req.session?.expiresAt,
          remainingSeconds: sessionRemainingSeconds
        }
      },
      'User context retrieved successfully',
      200
    );
  }
}

