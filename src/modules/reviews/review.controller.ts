import { Request, Response, NextFunction } from 'express';
import { ReviewQrService } from './reviewQr.service';
import { ReviewFeedbackService } from './reviewFeedback.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  createReviewQrSchema,
  updateReviewQrSchema,
  rotateReviewQrSchema,
  deactivateReviewQrSchema,
  updateFeedbackStatusSchema,
  createInternalNoteSchema,
  listFeedbackQuerySchema,
  reviewAnalyticsQuerySchema
} from './review.validation';

export class ReviewController {
  // ==========================================
  // Review QR Management (Staff)
  // ==========================================

  public static async createQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createReviewQrSchema.parse(req.body);
      const result = await ReviewQrService.createReviewQr(
        req.tenantId!,
        req.user!._id,
        validated,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, result, 'Review QR created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async rotateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = rotateReviewQrSchema.parse(req.body);
      const result = await ReviewQrService.rotateReviewQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.expiresAt,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, result, 'Review QR rotated successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async deactivateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = deactivateReviewQrSchema.parse(req.body);
      const result = await ReviewQrService.deactivateReviewQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.reason,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, result, 'Review QR deactivated successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async updateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateReviewQrSchema.parse(req.body);
      const result = await ReviewQrService.updateReviewQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, result, 'Review QR updated successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async listQrs(req: Request, res: Response, next: NextFunction) {
    try {
      const branchId = req.query.branchId as string | undefined;
      const qrs = await ReviewQrService.listReviewQrs(req.tenantId!, branchId);
      return ResponseUtil.success(res, qrs, 'Review QRs retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getQrById(req: Request, res: Response, next: NextFunction) {
    try {
      const qr = await ReviewQrService.getReviewQrById(req.tenantId!, req.params.id as string);
      return ResponseUtil.success(res, qr, 'Review QR retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  // ==========================================
  // Feedback Management (Staff)
  // ==========================================

  public static async listFeedback(req: Request, res: Response, next: NextFunction) {
    try {
      const validatedQuery = listFeedbackQuerySchema.parse(req.query);
      const result = await ReviewFeedbackService.listFeedback(req.tenantId!, validatedQuery);
      return ResponseUtil.success(
        res,
        result.data,
        'Feedback list retrieved successfully',
        200,
        { pagination: result.pagination }
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async getFeedbackById(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ReviewFeedbackService.getFeedbackById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, result, 'Feedback details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updateFeedbackStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateFeedbackStatusSchema.parse(req.body);
      const updated = await ReviewFeedbackService.updateFeedbackStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, updated, 'Feedback status updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async addInternalNote(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createInternalNoteSchema.parse(req.body);
      const note = await ReviewFeedbackService.addInternalNote(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.note,
        req.ip,
        req.get('user-agent')
      );
      return ResponseUtil.success(res, note, 'Internal note added successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async getInternalNotes(req: Request, res: Response, next: NextFunction) {
    try {
      const notes = await ReviewFeedbackService.getInternalNotes(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, notes, 'Internal notes retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getAnalytics(req: Request, res: Response, next: NextFunction) {
    try {
      const validatedQuery = reviewAnalyticsQuerySchema.parse(req.query);
      const analytics = await ReviewFeedbackService.getReviewAnalytics(
        req.tenantId!,
        validatedQuery
      );
      return ResponseUtil.success(res, analytics, 'Review analytics retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }
}
