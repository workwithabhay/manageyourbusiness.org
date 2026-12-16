import { Request, Response, NextFunction } from 'express';
import { PaymentMethodService } from './paymentMethod.service';
import { ManualUpiService } from './manualUpi.service';
import { PrivateStorageService } from '../../shared/storage/privateStorage.service';
import { ResponseUtil } from '../../shared/utils/response';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import {
  approvePaymentProofSchema,
  createPaymentMethodSchema,
  createPaymentRequestSchema,
  listPaymentMethodsQuerySchema,
  listPaymentProofsQuerySchema,
  listPaymentRequestsQuerySchema,
  rejectPaymentProofSchema,
  resendPaymentRequestSchema,
  submitPublicProofBodySchema,
  underReviewPaymentProofSchema,
  updatePaymentMethodSchema
} from './manualUpi.validation';

export class ManualUpiController {
  // ── Payment Methods Settings ────────────────────────────────────────────────

  public static async listPaymentMethods(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listPaymentMethodsQuerySchema.parse(req.query);
      const data = await PaymentMethodService.listMethods(req.tenantId!, query);
      return ResponseUtil.success(res, data, 'Payment methods retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getPaymentMethodById(req: Request, res: Response, next: NextFunction) {
    try {
      const doc = await PaymentMethodService.getMethodById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(
        res,
        PaymentMethodService.serializeMethod(doc),
        'Payment method retrieved successfully'
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async createPaymentMethod(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createPaymentMethodSchema.parse(req.body);
      const created = await PaymentMethodService.createMethod(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, created, 'Payment method configured successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async updatePaymentMethod(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updatePaymentMethodSchema.parse(req.body);
      const updated = await PaymentMethodService.updateMethod(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, updated, 'Payment method updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async deactivatePaymentMethod(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await PaymentMethodService.deactivateMethod(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, updated, 'Payment method deactivated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async uploadMethodStaticQr(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.uploadedFile) {
        throw new AppError(
          400,
          'Please upload a QR image (JPG, JPEG, PNG, or WebP).',
          ErrorCodes.UPLOAD_INVALID_FILE
        );
      }
      const updated = await PaymentMethodService.uploadStaticQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        {
          buffer: req.uploadedFile.buffer,
          mimetype: req.uploadedFile.mimetype
        }
      );
      return ResponseUtil.success(res, updated, 'Static UPI QR uploaded successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getMethodStaticQrImage(req: Request, res: Response, next: NextFunction) {
    try {
      const doc = await PaymentMethodService.getMethodById(
        req.tenantId!,
        req.params.id as string
      );
      const key = doc.qrConfiguration?.staticQrStorageKey;
      const mime = doc.qrConfiguration?.staticQrMimeType || 'image/png';
      if (!key) {
        throw new AppError(404, 'No static QR uploaded for this method.', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      const buffer = await PrivateStorageService.readImage(key);
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.status(200).send(buffer);
    } catch (err) {
      return next(err);
    }
  }

  // ── Customer Payment Requests ───────────────────────────────────────────────

  public static async createPaymentRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createPaymentRequestSchema.parse(req.body);
      const result = await ManualUpiService.createOrReusePaymentRequest(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(
        res,
        {
          paymentRequest: result.paymentRequest,
          paymentUrl: result.paymentUrl,
          emailSent: result.emailSent,
          reusedExisting: result.reusedExisting
        },
        result.reusedExisting
          ? 'Payment request synchronized cleanly'
          : 'Payment request generated successfully',
        result.reusedExisting ? 200 : 201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async listPaymentRequests(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listPaymentRequestsQuerySchema.parse(req.query);
      const result = await ManualUpiService.listPaymentRequests(req.tenantId!, query);
      return ResponseUtil.success(
        res,
        result.data,
        'Payment requests retrieved successfully',
        200,
        { pagination: result.pagination }
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async getPaymentRequestById(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ManualUpiService.getPaymentRequestById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, result, 'Payment request retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async resendPaymentRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = resendPaymentRequestSchema.parse(req.body || {});
      const result = await ManualUpiService.resendPaymentRequest(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Payment link rotated and processed successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async cancelPaymentRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Cancelled by staff';
      const updated = await ManualUpiService.cancelPaymentRequest(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        reason
      );
      return ResponseUtil.success(res, updated, 'Payment request cancelled successfully');
    } catch (err) {
      return next(err);
    }
  }

  // ── Staff Verification Proofs ───────────────────────────────────────────────

  public static async listPaymentProofs(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listPaymentProofsQuerySchema.parse(req.query);
      const result = await ManualUpiService.listPaymentProofs(req.tenantId!, query);
      return ResponseUtil.success(
        res,
        result.data,
        'Payment proofs retrieved successfully',
        200,
        {
          pagination: result.pagination,
          summary: result.summary
        }
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async getPaymentProofById(req: Request, res: Response, next: NextFunction) {
    try {
      const proof = await ManualUpiService.getPaymentProofById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(
        res,
        ManualUpiService.serializeProof(proof),
        'Payment proof retrieved successfully'
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async getPaymentProofScreenshot(req: Request, res: Response, next: NextFunction) {
    try {
      const proof = await ManualUpiService.getPaymentProofById(
        req.tenantId!,
        req.params.id as string
      );
      const buffer = await PrivateStorageService.readImage(proof.screenshotStorageKey);
      res.setHeader('Content-Type', proof.screenshotMimeType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.status(200).send(buffer);
    } catch (err) {
      return next(err);
    }
  }

  public static async approvePaymentProof(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = approvePaymentProofSchema.parse(req.body);
      const result = await ManualUpiService.approveProof(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Payment proof approved and ledger updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async rejectPaymentProof(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = rejectPaymentProofSchema.parse(req.body);
      const result = await ManualUpiService.rejectProof(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Payment proof rejected');
    } catch (err) {
      return next(err);
    }
  }

  public static async markPaymentProofUnderReview(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = underReviewPaymentProofSchema.parse(req.body || {});
      const result = await ManualUpiService.markUnderReview(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.notes
      );
      return ResponseUtil.success(res, result, 'Payment proof marked as under review');
    } catch (err) {
      return next(err);
    }
  }

  // ── Public Customer Payment Endpoints ───────────────────────────────────────

  public static async getPublicPaymentPage(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ManualUpiService.getPublicPaymentDetails(req.params.token as string);
      return ResponseUtil.success(res, data, 'Payment request loaded successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async submitPublicPaymentProof(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.uploadedFile) {
        throw new AppError(
          400,
          'Please attach a payment screenshot image (JPG, JPEG, PNG, or WebP).',
          ErrorCodes.UPLOAD_INVALID_FILE
        );
      }
      const body = submitPublicProofBodySchema.parse(req.body || {});
      const result = await ManualUpiService.submitPublicProof({
        rawToken: req.params.token as string,
        body,
        file: {
          buffer: req.uploadedFile.buffer,
          mimetype: req.uploadedFile.mimetype
        },
        meta: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        }
      });
      return ResponseUtil.success(
        res,
        result,
        'Your payment proof has been submitted successfully. Our team will verify your payment and update your payment status.',
        result.isIdempotentReplay ? 200 : 201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async resubmitPublicPaymentProof(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.uploadedFile) {
        throw new AppError(
          400,
          'Please attach a corrected payment screenshot image.',
          ErrorCodes.UPLOAD_INVALID_FILE
        );
      }
      const body = submitPublicProofBodySchema.parse(req.body || {});
      const result = await ManualUpiService.submitPublicProof({
        rawToken: req.params.token as string,
        expectedResubmitProofId: req.params.proofId as string,
        body,
        file: {
          buffer: req.uploadedFile.buffer,
          mimetype: req.uploadedFile.mimetype
        },
        meta: {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent']
        }
      });
      return ResponseUtil.success(
        res,
        result,
        'Your corrected payment proof has been submitted successfully. Our team will verify your payment and update your payment status.',
        result.isIdempotentReplay ? 200 : 201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async serveSignedPrivateMedia(req: Request, res: Response, next: NextFunction) {
    try {
      const payload = PrivateStorageService.verifySignedMediaToken(
        req.params.signedToken as string
      );
      const buffer = await PrivateStorageService.readImage(payload.k);
      res.setHeader('Content-Type', payload.m);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      return res.status(200).send(buffer);
    } catch (err) {
      return next(err);
    }
  }
}

