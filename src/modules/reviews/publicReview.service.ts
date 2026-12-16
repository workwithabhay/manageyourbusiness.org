import crypto from 'crypto';
import { Types } from 'mongoose';
import { ReviewQrModel } from './reviewQr.model';
import { ReviewFeedbackModel } from './reviewFeedback.model';
import { CustomerModel } from '../customers/customer.model';
import { TenantModel } from '../tenants/tenant.model';
import { BranchModel } from '../branches/branch.model';
import { ReviewQrStatus, FeedbackStatus, FeedbackSource } from '../../shared/enums/review.enum';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { CryptoUtil } from '../../shared/utils/crypto';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface PublicReviewLandingResponse {
  businessName: string;
  branchName?: string;
  name: string;
  greeting: string;
  description: string;
  theme: {
    primaryColor: string;
    backgroundColor: string;
    logoUrl?: string;
  };
  publicReviewEnabled: boolean;
  googleReviewEnabled: boolean;
  googleReviewUrl: string | null;
}

export interface PublicReviewSubmitInput {
  rating: number;
  feedbackText?: string;
  tags?: string[];
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  idempotencyKey?: string;
}

export interface PublicReviewSubmitResponse {
  success: boolean;
  replayed?: boolean;
  message: string;
  feedbackId: Types.ObjectId | string;
  rating: number;
  googleReviewUrl: string | null;
  googleReviewInvitation: string | null;
}

export class PublicReviewService {
  /**
   * Computes SHA-256 hash of a raw QR token string.
   */
  private static hashToken(token: string): string {
    return crypto.createHash('sha256').update(token.trim()).digest('hex');
  }

  /**
   * Retrieves public landing page details for a review QR token.
   * Safe for public consumption — never leaks internal IDs, tokenHash, or staff info.
   */
  public static async getPublicReviewLanding(rawToken: string): Promise<PublicReviewLandingResponse> {
    if (!rawToken || typeof rawToken !== 'string') {
      throw new AppError(400, 'Review QR token is required', ErrorCodes.REVIEW_QR_INVALID_TOKEN);
    }

    const tokenHash = this.hashToken(rawToken);
    const qr = await ReviewQrModel.findOne({ tokenHash });

    if (!qr) {
      throw new AppError(404, 'Review QR not found or token invalid', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    if (qr.status !== ReviewQrStatus.ACTIVE) {
      throw new AppError(400, 'This review QR code is no longer active', ErrorCodes.REVIEW_QR_INACTIVE);
    }

    if (qr.expiresAt && new Date() > qr.expiresAt) {
      throw new AppError(400, 'This review QR code has expired', ErrorCodes.REVIEW_QR_EXPIRED);
    }

    const tenant = await TenantModel.findById(qr.tenantId);
    let branchName: string | undefined;

    if (qr.branchId) {
      const branch = await BranchModel.findById(qr.branchId);
      if (branch) {
        branchName = branch.name;
      }
    }

    return {
      businessName: tenant?.name || 'Business',
      branchName,
      name: qr.name,
      greeting: qr.greeting || 'How was your experience with us today?',
      description: qr.description || 'We value your honest feedback to help us serve you better.',
      theme: {
        primaryColor: qr.theme?.primaryColor || '#4F46E5',
        backgroundColor: qr.theme?.backgroundColor || '#F9FAFB',
        logoUrl: qr.theme?.logoUrl || tenant?.logoUrl
      },
      publicReviewEnabled: qr.publicReviewEnabled,
      googleReviewEnabled: Boolean(qr.googleReviewUrl && qr.publicReviewEnabled),
      googleReviewUrl: qr.publicReviewEnabled && qr.googleReviewUrl ? qr.googleReviewUrl : null
    };
  }

  /**
   * Submits a customer review via public review QR.
   *
   * =========================================================================
   * CRITICAL ANTI-GATING REQUIREMENT (Google Business Review Policy Compliance)
   * =========================================================================
   * Regardless of whether the customer leaves a 1-star, 2-star, 3-star, 4-star,
   * or 5-star rating, the Google review opportunity (link and invitation) MUST
   * be returned UNCONDITIONALLY if the business has public review enabled and
   * configured a Google review URL.
   *
   * Hiding, filtering, or diverting negative reviews away from Google is strictly
   * prohibited by anti-review gating rules and our platform policy.
   * =========================================================================
   */
  public static async submitPublicReview(
    rawToken: string,
    input: PublicReviewSubmitInput,
    clientIp?: string,
    userAgent?: string
  ): Promise<PublicReviewSubmitResponse> {
    if (!rawToken || typeof rawToken !== 'string') {
      throw new AppError(400, 'Review QR token is required', ErrorCodes.REVIEW_QR_INVALID_TOKEN);
    }

    const tokenHash = this.hashToken(rawToken);
    const qr = await ReviewQrModel.findOne({ tokenHash });

    if (!qr) {
      throw new AppError(404, 'Review QR not found or token invalid', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    if (qr.status !== ReviewQrStatus.ACTIVE) {
      throw new AppError(400, 'This review QR code is no longer active', ErrorCodes.REVIEW_QR_INACTIVE);
    }

    if (qr.expiresAt && new Date() > qr.expiresAt) {
      throw new AppError(400, 'This review QR code has expired', ErrorCodes.REVIEW_QR_EXPIRED);
    }

    // Idempotency replay check
    if (input.idempotencyKey) {
      const existing = await ReviewFeedbackModel.findOne({
        tenantId: qr.tenantId,
        idempotencyKey: input.idempotencyKey.trim()
      });

      if (existing) {
        // Payload mismatch validation: reject if previously submitted with different rating or conflicting identity
        const ratingMismatch = existing.rating !== input.rating;
        const phoneMismatch = Boolean(
          input.customerPhone &&
            existing.customerPhone &&
            CryptoUtil.normalizePhone(input.customerPhone) !== CryptoUtil.normalizePhone(existing.customerPhone)
        );
        const emailMismatch = Boolean(
          input.customerEmail &&
            existing.customerEmail &&
            CryptoUtil.normalizeEmail(input.customerEmail) !== CryptoUtil.normalizeEmail(existing.customerEmail)
        );

        if (ratingMismatch || phoneMismatch || emailMismatch) {
          throw new AppError(
            409,
            'Idempotency key was previously submitted with a different rating or payload.',
            ErrorCodes.IDEMPOTENCY_CONFLICT
          );
        }

        // Return existing submission result (idempotent replay)
        const googleReviewUrl = qr.publicReviewEnabled && qr.googleReviewUrl ? qr.googleReviewUrl : null;
        const googleReviewInvitation = googleReviewUrl
          ? 'We invite you to also share your review publicly on Google!'
          : null;

        return {
          success: true,
          replayed: true,
          message: 'Thank you for your feedback!',
          feedbackId: existing._id,
          rating: existing.rating,
          googleReviewUrl,
          googleReviewInvitation
        };
      }
    }

    // Customer resolution (optional linking with ambiguity protection)
    let customerId: Types.ObjectId | undefined;
    let customerName = input.customerName?.trim();

    const normalizedPhone = input.customerPhone ? CryptoUtil.normalizePhone(input.customerPhone) : undefined;
    const normalizedEmail = input.customerEmail ? CryptoUtil.normalizeEmail(input.customerEmail) : undefined;

    let phoneCustomer = null;
    let emailCustomer = null;

    if (normalizedPhone) {
      phoneCustomer = await CustomerModel.findOne({
        tenantId: qr.tenantId,
        normalizedPhone
      });
    }

    if (normalizedEmail) {
      emailCustomer = await CustomerModel.findOne({
        tenantId: qr.tenantId,
        normalizedEmail
      });
    }

    // Ambiguity check: if both phone and email were supplied and belong to DIFFERENT customers
    if (phoneCustomer && emailCustomer) {
      if (phoneCustomer._id.equals(emailCustomer._id)) {
        // Unambiguous identity match
        customerId = phoneCustomer._id;
        if (!customerName) {
          customerName = phoneCustomer.fullName;
        }
      } else {
        // Conflicting identities! Do not link to either customer to avoid cross-customer data corruption
        customerId = undefined;
      }
    } else if (phoneCustomer) {
      customerId = phoneCustomer._id;
      if (!customerName) {
        customerName = phoneCustomer.fullName;
      }
    } else if (emailCustomer) {
      customerId = emailCustomer._id;
      if (!customerName) {
        customerName = emailCustomer.fullName;
      }
    }

    if (!customerName) {
      customerName = 'Anonymous';
    }

    const publicReviewLinkShown = Boolean(qr.googleReviewUrl && qr.publicReviewEnabled);

    // Create review feedback record
    let feedback;
    try {
      feedback = await ReviewFeedbackModel.create({
        tenantId: qr.tenantId,
        branchId: qr.branchId,
        reviewQrId: qr._id,
        customerId,
        customerName,
        customerEmail: input.customerEmail ? CryptoUtil.normalizeEmail(input.customerEmail) : undefined,
        customerPhone: input.customerPhone ? input.customerPhone.trim() : undefined,
        rating: input.rating,
        feedbackText: input.feedbackText?.trim() || undefined,
        tags: input.tags,
        feedbackStatus: FeedbackStatus.NEW,
        source: FeedbackSource.PUBLIC_QR,
        publicReviewLinkShown,
        idempotencyKey: input.idempotencyKey?.trim() || undefined,
        submittedAt: new Date()
      });
    } catch (err: unknown) {
      // If concurrent request collided on the same idempotency key
      if (input.idempotencyKey && (err as { code?: number })?.code === 11000) {
        const replayedFeedback = await ReviewFeedbackModel.findOne({
          tenantId: qr.tenantId,
          idempotencyKey: input.idempotencyKey.trim()
        });
        if (replayedFeedback) {
          // Payload mismatch validation on concurrent collision replay
          if (replayedFeedback.rating !== input.rating) {
            throw new AppError(
              409,
              'Idempotency key was previously submitted with a different rating or payload.',
              ErrorCodes.IDEMPOTENCY_CONFLICT
            );
          }
          const googleReviewUrl = qr.publicReviewEnabled && qr.googleReviewUrl ? qr.googleReviewUrl : null;
          return {
            success: true,
            replayed: true,
            message: 'Thank you for your feedback!',
            feedbackId: replayedFeedback._id,
            rating: replayedFeedback.rating,
            googleReviewUrl,
            googleReviewInvitation: googleReviewUrl
              ? 'We invite you to also share your review publicly on Google!'
              : null
          };
        }
      }
      throw err;
    }

    // Audit log submission
    await AuditService.log({
      actorType: 'ANONYMOUS',
      tenantId: qr.tenantId,
      action: 'FEEDBACK_SUBMITTED',
      resourceType: 'ReviewFeedback',
      resourceId: feedback._id.toString(),
      metadata: {
        rating: feedback.rating,
        qrId: qr._id.toString(),
        hasText: Boolean(feedback.feedbackText),
        publicReviewLinkShown: feedback.publicReviewLinkShown
      },
      ipAddress: clientIp,
      userAgent
    });

    // =========================================================================
    // ANTI-GATING: Google review URL and invitation are returned to EVERY rating
    // (1, 2, 3, 4, 5 stars) equally without any conditional divergence!
    // =========================================================================
    const googleReviewUrl = qr.publicReviewEnabled && qr.googleReviewUrl ? qr.googleReviewUrl : null;
    const googleReviewInvitation = googleReviewUrl
      ? 'We invite you to also share your review publicly on Google!'
      : null;

    const isNegative = feedback.rating <= 2;
    void NotificationService.trigger({
      tenantId: qr.tenantId,
      branchId: qr.branchId,
      category: NotificationCategory.REVIEW,
      eventType: isNegative ? 'NEGATIVE_FEEDBACK_RECEIVED' : 'FEEDBACK_SUBMITTED',
      priority: isNegative ? NotificationPriority.HIGH : NotificationPriority.LOW,
      title: isNegative
        ? `Negative Feedback Alert (${feedback.rating}/5★)`
        : `New ${feedback.rating}-Star Customer Feedback`,
      message: `${feedback.customerName || 'A customer'} submitted a ${feedback.rating}-star rating${feedback.feedbackText ? `: "${feedback.feedbackText.slice(0, 120)}"` : '.'}`,
      actionUrl: '/reviews',
      entityType: 'ReviewFeedback',
      entityId: feedback._id.toString(),
      idempotencyKey: `fb_sub_${feedback._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return {
      success: true,
      message: 'Thank you for your feedback!',
      feedbackId: feedback._id,
      rating: feedback.rating,
      googleReviewUrl,
      googleReviewInvitation
    };
  }
}

