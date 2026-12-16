import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AttendanceQrService } from './attendanceQr.service';
import { CustomerDeviceService, DEVICE_COOKIE_NAME } from './customerDevice.service';
import { ResponseUtil } from '../../shared/utils/response';
import { getCookieOptions } from '../../config/security';

const DEVICE_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

const validateQrSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required')
});

const requestEnrollOtpSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required'),
  email: z.string().trim().email('Valid email is required')
});

const verifyEnrollOtpSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required'),
  email: z.string().trim().email('Valid email is required'),
  otp: z.string().trim().length(6, '6-digit OTP is required'),
  deviceUuid: z.string().trim().min(8, 'Device identifier is required').max(128),
  deviceLabel: z.string().trim().max(120).optional()
});

const enrollCodeSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required'),
  enrollmentCode: z.string().trim().min(6, 'Enrollment code is required').max(40),
  deviceUuid: z.string().trim().min(8, 'Device identifier is required').max(128),
  deviceLabel: z.string().trim().max(120).optional()
});

const scanSchema = z
  .object({
    qrToken: z.string().trim().min(10, 'Valid QR token is required'),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    accuracy: z.number().min(0).optional(),
    idempotencyKey: z.string().trim().min(1).max(100).optional()
  })
  .refine((data) => (data.latitude === undefined) === (data.longitude === undefined), {
    message: 'Both latitude and longitude must be provided together.',
    path: ['latitude']
  });

export class PublicAttendanceController {
  public static async validateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = validateQrSchema.parse(req.body);
      const result = await AttendanceQrService.verifyQrForPublic(validated.qrToken);
      return ResponseUtil.success(res, result, 'Attendance QR code is valid');
    } catch (err) {
      return next(err);
    }
  }

  public static async getDeviceStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const rawDeviceToken = req.cookies?.[DEVICE_COOKIE_NAME] as string | undefined;
      const qrToken = typeof req.query.qrToken === 'string' ? req.query.qrToken : undefined;
      const result = await CustomerDeviceService.getDeviceStatus(rawDeviceToken, qrToken);
      return ResponseUtil.success(res, result, 'Device status retrieved');
    } catch (err) {
      return next(err);
    }
  }

  public static async requestEnrollmentOtp(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = requestEnrollOtpSchema.parse(req.body);
      const result = await CustomerDeviceService.requestEnrollmentOtp(validated, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent')
      });
      return ResponseUtil.success(res, result, result.message, 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async verifyEnrollmentOtp(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = verifyEnrollOtpSchema.parse(req.body);
      const result = await CustomerDeviceService.verifyEnrollmentOtp(validated, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent')
      });

      res.cookie(DEVICE_COOKIE_NAME, result.rawDeviceToken, getCookieOptions(DEVICE_COOKIE_MAX_AGE_MS));

      return ResponseUtil.success(
        res,
        {
          registered: true,
          device: result.device,
          customer: result.customer,
          branch: result.branch,
          tenant: result.tenant,
          currentSession: null
        },
        'This device is registered for attendance.',
        201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async enrollWithCode(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = enrollCodeSchema.parse(req.body);
      const result = await CustomerDeviceService.enrollWithCode(validated, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent')
      });

      res.cookie(DEVICE_COOKIE_NAME, result.rawDeviceToken, getCookieOptions(DEVICE_COOKIE_MAX_AGE_MS));

      return ResponseUtil.success(
        res,
        {
          registered: true,
          device: result.device,
          customer: result.customer,
          branch: result.branch,
          tenant: result.tenant,
          currentSession: null
        },
        'This device is registered for attendance.',
        201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async scan(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = scanSchema.parse(req.body);
      const rawDeviceToken = req.cookies?.[DEVICE_COOKIE_NAME] as string | undefined;
      const result = await CustomerDeviceService.scanWithDevice(rawDeviceToken, validated, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        requestId: req.headers['x-request-id'] as string
      });
      const message =
        result.action === 'CHECK_IN'
          ? 'Check-in successful'
          : 'Check-out successful';
      return ResponseUtil.success(res, result, message, result.action === 'CHECK_IN' ? 201 : 200);
    } catch (err) {
      return next(err);
    }
  }
}

