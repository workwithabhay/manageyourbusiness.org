import { Request, Response, NextFunction } from 'express';
import { PublicReviewService } from './publicReview.service';
import { ResponseUtil } from '../../shared/utils/response';
import { publicReviewSubmitSchema } from './review.validation';

export class PublicReviewController {
  /**
   * Retrieves public branding, greeting, and review options for a review QR code.
   */
  public static async getLanding(req: Request, res: Response, next: NextFunction) {
    try {
      const landing = await PublicReviewService.getPublicReviewLanding(req.params.token as string);
      return ResponseUtil.success(res, landing, 'Review landing details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  /**
   * Submits a customer review.
   * Unconditionally returns Google review invitation for all ratings (1-5) without gating.
   */
  public static async submitReview(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = publicReviewSubmitSchema.parse(req.body);
      const result = await PublicReviewService.submitPublicReview(
        req.params.token as string,
        validated,
        req.ip,
        req.get('user-agent')
      );
      const statusCode = result.replayed ? 200 : 201;
      return ResponseUtil.success(res, result, result.message, statusCode);
    } catch (err) {
      return next(err);
    }
  }
}

