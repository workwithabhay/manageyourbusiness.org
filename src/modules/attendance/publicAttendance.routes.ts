import { Router, Request, Response, NextFunction } from 'express';
import { PublicAttendanceController } from './publicAttendance.controller';
import { attendanceActionRateLimiter } from '../../middleware/rateLimiter';
import { env } from '../../config/env';
import { ResponseUtil } from '../../shared/utils/response';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export const publicAttendanceRoutes = Router();

const allowedOrigins = env.CORS_ORIGINS.split(',').map((o) => o.trim());

/**
 * CSRF guard for cookie-authenticated public attendance endpoints.
 * Verifies Origin (when sent by browsers) and/or custom X-Requested-With header.
 */
function verifyCookieCsrf(req: Request, res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (origin && env.NODE_ENV !== 'test' && env.NODE_ENV !== 'development') {
    if (!allowedOrigins.includes(origin)) {
      ResponseUtil.error(res, 'Cross-origin request blocked by CSRF policy.', 403, ErrorCodes.AUTH_FORBIDDEN);
      return;
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const hasCustomHeader = Boolean(req.get('x-requested-with')) || req.is('application/json');
    if (!hasCustomHeader) {
      ResponseUtil.error(res, 'Missing CSRF protection header.', 403, ErrorCodes.AUTH_FORBIDDEN);
      return;
    }
  }
  next();
}

publicAttendanceRoutes.get('/device/status', PublicAttendanceController.getDeviceStatus);

publicAttendanceRoutes.post(
  '/qr/validate',
  attendanceActionRateLimiter,
  PublicAttendanceController.validateQr
);

publicAttendanceRoutes.post(
  '/device/enroll-otp/request',
  attendanceActionRateLimiter,
  PublicAttendanceController.requestEnrollmentOtp
);

publicAttendanceRoutes.post(
  '/device/enroll-otp/verify',
  attendanceActionRateLimiter,
  verifyCookieCsrf,
  PublicAttendanceController.verifyEnrollmentOtp
);

publicAttendanceRoutes.post(
  '/device/enroll-code',
  attendanceActionRateLimiter,
  verifyCookieCsrf,
  PublicAttendanceController.enrollWithCode
);

publicAttendanceRoutes.post(
  '/scan',
  attendanceActionRateLimiter,
  verifyCookieCsrf,
  PublicAttendanceController.scan
);

