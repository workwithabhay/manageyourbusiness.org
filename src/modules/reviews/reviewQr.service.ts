import crypto from 'crypto';
import { Types } from 'mongoose';
import { ReviewQrModel, IReviewQr, IReviewQrTheme } from './reviewQr.model';
import { BranchModel } from '../branches/branch.model';
import { ReviewQrStatus } from '../../shared/enums/review.enum';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';

export interface CreateReviewQrInput {
  branchId?: string;
  name?: string;
  greeting?: string;
  description?: string;
  theme?: IReviewQrTheme;
  googleReviewUrl?: string;
  publicReviewEnabled?: boolean;
  expiresAt?: string;
}

export interface UpdateReviewQrInput {
  name?: string;
  branchId?: string | null;
  greeting?: string;
  description?: string;
  theme?: IReviewQrTheme;
  googleReviewUrl?: string | null;
  publicReviewEnabled?: boolean;
  expiresAt?: string | null;
}

export interface ReviewQrCreatedResult {
  qr: any;
  rawToken: string;
}

export class ReviewQrService {
  /**
   * Generates a 32-byte crypto token and its SHA-256 hash.
   */
  private static generateTokenPair(): { rawToken: string; tokenHash: string } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
  }

  /**
   * Generates a human-friendly unique code for this QR.
   */
  private static generateQrCode(): string {
    return `REV-QR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  /**
   * Creates a new review QR code for a tenant (and optional branch).
   */
  public static async createReviewQr(
    tenantId: string | Types.ObjectId,
    userId: string | Types.ObjectId,
    input: CreateReviewQrInput,
    clientIp?: string,
    userAgent?: string
  ): Promise<ReviewQrCreatedResult> {
    const { rawToken, tokenHash } = this.generateTokenPair();
    const code = this.generateQrCode();

    if (input.branchId) {
      if (!Types.ObjectId.isValid(input.branchId)) {
        throw new AppError(400, 'Invalid branch ID format', ErrorCodes.VALIDATION_ERROR);
      }
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(input.branchId),
        tenantId: new Types.ObjectId(String(tenantId))
      });
      if (!branch) {
        throw new AppError(404, 'Branch not found or does not belong to this business', ErrorCodes.RESOURCE_NOT_FOUND);
      }
    }

    const qr = await ReviewQrModel.create({
      tenantId: new Types.ObjectId(String(tenantId)),
      branchId: input.branchId ? new Types.ObjectId(input.branchId) : undefined,
      name: input.name?.trim() || 'Main Review QR',
      code,
      tokenHash,
      status: ReviewQrStatus.ACTIVE,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : undefined,
      greeting: input.greeting?.trim(),
      description: input.description?.trim(),
      theme: input.theme || {},
      googleReviewUrl: input.googleReviewUrl?.trim() || undefined,
      publicReviewEnabled: input.publicReviewEnabled !== undefined ? input.publicReviewEnabled : true,
      createdBy: new Types.ObjectId(String(userId)),
      updatedBy: new Types.ObjectId(String(userId))
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId,
      action: 'REVIEW_QR_CREATED',
      resourceType: 'ReviewQr',
      resourceId: qr._id.toString(),
      metadata: {
        code: qr.code,
        name: qr.name,
        branchId: input.branchId,
        publicReviewEnabled: qr.publicReviewEnabled,
        hasGoogleUrl: Boolean(qr.googleReviewUrl)
      },
      ipAddress: clientIp,
      userAgent
    });

    return {
      qr: qr.toJSON(),
      rawToken
    };
  }

  /**
   * Rotates a review QR token, instantly invalidating the previous token.
   */
  public static async rotateReviewQr(
    tenantId: string | Types.ObjectId,
    qrId: string,
    userId: string | Types.ObjectId,
    expiresAt?: string,
    clientIp?: string,
    userAgent?: string
  ): Promise<ReviewQrCreatedResult> {
    const qr = await ReviewQrModel.findOne({
      _id: new Types.ObjectId(qrId),
      tenantId: new Types.ObjectId(String(tenantId))
    });

    if (!qr) {
      throw new AppError(404, 'Review QR not found', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    const { rawToken, tokenHash } = this.generateTokenPair();

    qr.tokenHash = tokenHash;
    qr.status = ReviewQrStatus.ACTIVE;
    qr.rotatedAt = new Date();
    qr.lastRotatedBy = new Types.ObjectId(String(userId));
    qr.updatedBy = new Types.ObjectId(String(userId));
    if (expiresAt) {
      qr.expiresAt = new Date(expiresAt);
    }

    await qr.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId,
      action: 'REVIEW_QR_ROTATED',
      resourceType: 'ReviewQr',
      resourceId: qr._id.toString(),
      metadata: {
        code: qr.code,
        rotatedAt: qr.rotatedAt
      },
      ipAddress: clientIp,
      userAgent
    });

    return {
      qr: qr.toJSON(),
      rawToken
    };
  }

  /**
   * Deactivates a review QR code.
   */
  public static async deactivateReviewQr(
    tenantId: string | Types.ObjectId,
    qrId: string,
    userId: string | Types.ObjectId,
    reason?: string,
    clientIp?: string,
    userAgent?: string
  ): Promise<any> {
    const qr = await ReviewQrModel.findOne({
      _id: new Types.ObjectId(qrId),
      tenantId: new Types.ObjectId(String(tenantId))
    });

    if (!qr) {
      throw new AppError(404, 'Review QR not found', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    qr.status = ReviewQrStatus.INACTIVE;
    qr.deactivatedAt = new Date();
    qr.deactivatedBy = new Types.ObjectId(String(userId));
    qr.updatedBy = new Types.ObjectId(String(userId));

    await qr.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId,
      action: 'REVIEW_QR_DEACTIVATED',
      resourceType: 'ReviewQr',
      resourceId: qr._id.toString(),
      metadata: {
        code: qr.code,
        reason
      },
      ipAddress: clientIp,
      userAgent
    });

    return qr.toJSON();
  }

  /**
   * Updates review QR configuration (greeting, branding, theme, google review URL).
   */
  public static async updateReviewQr(
    tenantId: string | Types.ObjectId,
    qrId: string,
    userId: string | Types.ObjectId,
    input: UpdateReviewQrInput,
    clientIp?: string,
    userAgent?: string
  ): Promise<any> {
    const qr = await ReviewQrModel.findOne({
      _id: new Types.ObjectId(qrId),
      tenantId: new Types.ObjectId(String(tenantId))
    });

    if (!qr) {
      throw new AppError(404, 'Review QR not found', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    if (input.name !== undefined) qr.name = input.name.trim();
    if (input.branchId !== undefined) {
      if (input.branchId) {
        if (!Types.ObjectId.isValid(input.branchId)) {
          throw new AppError(400, 'Invalid branch ID format', ErrorCodes.VALIDATION_ERROR);
        }
        const branch = await BranchModel.findOne({
          _id: new Types.ObjectId(input.branchId),
          tenantId: new Types.ObjectId(String(tenantId))
        });
        if (!branch) {
          throw new AppError(404, 'Branch not found or does not belong to this business', ErrorCodes.RESOURCE_NOT_FOUND);
        }
        qr.branchId = new Types.ObjectId(input.branchId);
      } else {
        qr.branchId = undefined;
      }
    }
    if (input.greeting !== undefined) qr.greeting = input.greeting?.trim();
    if (input.description !== undefined) qr.description = input.description?.trim();
    if (input.theme !== undefined) qr.theme = input.theme;
    if (input.googleReviewUrl !== undefined) {
      qr.googleReviewUrl = input.googleReviewUrl?.trim() || undefined;
    }
    if (input.publicReviewEnabled !== undefined) qr.publicReviewEnabled = input.publicReviewEnabled;
    if (input.expiresAt !== undefined) {
      qr.expiresAt = input.expiresAt ? new Date(input.expiresAt) : undefined;
    }
    qr.updatedBy = new Types.ObjectId(String(userId));

    await qr.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId,
      action: 'REVIEW_QR_UPDATED',
      resourceType: 'ReviewQr',
      resourceId: qr._id.toString(),
      metadata: {
        code: qr.code,
        hasGoogleUrl: Boolean(qr.googleReviewUrl),
        publicReviewEnabled: qr.publicReviewEnabled
      },
      ipAddress: clientIp,
      userAgent
    });

    return qr.toJSON();
  }

  /**
   * Lists review QRs for a tenant.
   */
  public static async listReviewQrs(
    tenantId: string | Types.ObjectId,
    branchId?: string
  ): Promise<IReviewQr[]> {
    const filter: Record<string, unknown> = {
      tenantId: new Types.ObjectId(String(tenantId))
    };
    if (branchId) {
      filter.branchId = new Types.ObjectId(branchId);
    }

    return ReviewQrModel.find(filter)
      .populate('branchId', 'name isDefault')
      .sort({ createdAt: -1 });
  }

  /**
   * Retrieves a review QR by ID.
   */
  public static async getReviewQrById(
    tenantId: string | Types.ObjectId,
    qrId: string
  ): Promise<IReviewQr> {
    const qr = await ReviewQrModel.findOne({
      _id: new Types.ObjectId(qrId),
      tenantId: new Types.ObjectId(String(tenantId))
    }).populate('branchId', 'name isDefault');

    if (!qr) {
      throw new AppError(404, 'Review QR not found', ErrorCodes.REVIEW_QR_NOT_FOUND);
    }

    return qr;
  }
}
