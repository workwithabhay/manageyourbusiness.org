import { Request, Response, NextFunction } from 'express';
import { QrService } from './qr.service';
import { ResponseUtil } from '../../shared/utils/response';

export class QrController {
  public static async getRegistrationQr(req: Request, res: Response, next: NextFunction) {
    try {
      const qrData = await QrService.getRegistrationQr(req.tenantId!);
      return ResponseUtil.success(res, qrData, 'Registration QR details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async rotateQrToken(req: Request, res: Response, next: NextFunction) {
    try {
      const qrData = await QrService.rotateQrToken(
        req.tenantId!,
        req.user!._id,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(
        res,
        qrData,
        'Registration QR code successfully rotated. Previous QR code is now invalidated.'
      );
    } catch (err) {
      return next(err);
    }
  }
}

