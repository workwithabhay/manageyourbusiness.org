import { Request, Response, NextFunction } from 'express';
import { PublicRegistrationService } from './publicRegistration.service';
import { ResponseUtil } from '../../shared/utils/response';

export class PublicRegistrationController {
  /**
   * GET /api/v1/public/registration/:token
   * Load sanitized public form schema
   */
  public static async getFormSchema(req: Request, res: Response, next: NextFunction) {
    try {
      const token = req.params.token as string;
      const schema = await PublicRegistrationService.getPublicFormSchema(token);
      return ResponseUtil.success(
        res,
        schema,
        'Public registration schema retrieved successfully'
      );
    } catch (err) {
      return next(err);
    }
  }

  /**
   * POST /api/v1/public/registration/:token/submit
   * Submit registration data from customer
   */
  public static async submitRegistration(req: Request, res: Response, next: NextFunction) {
    try {
      const token = req.params.token as string;
      const { idempotencyKey, branchId, data } = req.body || {};

      const result = await PublicRegistrationService.submitRegistration(
        token,
        {
          idempotencyKey,
          branchId,
          data: data || {}
        },
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );

      const message = result.isIdempotentReplay
        ? 'Your registration was previously submitted and confirmed.'
        : 'Registration completed successfully! Welcome to our facility.';

      return ResponseUtil.success(
        res,
        result,
        message,
        result.isIdempotentReplay ? 200 : 201
      );
    } catch (err) {
      return next(err);
    }
  }
}
