import { Types } from 'mongoose';
import { PaymentMethodModel, IPaymentMethodConfig } from './paymentMethod.model';
import { BranchModel } from '../branches/branch.model';
import { TenantModel } from '../tenants/tenant.model';
import {
  PaymentMethodConfigType,
  PaymentMethodQrMode
} from '../../shared/enums/payment.enum';
import {
  ConflictError,
  NotFoundError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import {
  PrivateStorageService,
  AllowedImageMime
} from '../../shared/storage/privateStorage.service';
import {
  normalizeAndValidateUpiId,
  sanitizePlainText
} from './upi.util';
import { z } from 'zod';
import {
  createPaymentMethodSchema,
  updatePaymentMethodSchema,
  listPaymentMethodsQuerySchema
} from './manualUpi.validation';

export type CreatePaymentMethodInput = z.infer<typeof createPaymentMethodSchema>;
export type UpdatePaymentMethodInput = z.infer<typeof updatePaymentMethodSchema>;
export type ListPaymentMethodsQuery = z.infer<typeof listPaymentMethodsQuerySchema>;

export interface PaymentMethodDto {
  _id: string;
  tenantId: string;
  branchId?: { _id: string; name: string } | string | null;
  scopeKey: string;
  methodType: PaymentMethodConfigType;
  upiId: string;
  displayName: string;
  businessName: string;
  qrConfiguration: {
    mode: PaymentMethodQrMode;
    hasStaticQr: boolean;
    staticQrUpdatedAt?: Date;
    staticQrSignedUrl?: string;
  };
  instructions?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export class PaymentMethodService {
  private static toScopeKey(branchId?: string | Types.ObjectId | null): string {
    return branchId ? branchId.toString() : 'DEFAULT';
  }

  public static serializeMethod(doc: IPaymentMethodConfig): PaymentMethodDto {
    const obj = doc.toJSON() as Record<string, any>;
    const qrCfg = doc.qrConfiguration || { mode: PaymentMethodQrMode.DYNAMIC };
    const hasStaticQr = Boolean(qrCfg.staticQrStorageKey);
    const staticQrSignedUrl =
      hasStaticQr && qrCfg.staticQrStorageKey && qrCfg.staticQrMimeType
        ? PrivateStorageService.buildSignedMediaUrl({
            storageKey: qrCfg.staticQrStorageKey,
            tenantId: doc.tenantId.toString(),
            mimeType: qrCfg.staticQrMimeType as AllowedImageMime
          })
        : undefined;

    return {
      _id: String(obj._id),
      tenantId: String(obj.tenantId),
      branchId: obj.branchId ?? null,
      scopeKey: obj.scopeKey,
      methodType: obj.methodType,
      upiId: obj.upiId,
      displayName: obj.displayName,
      businessName: obj.businessName,
      qrConfiguration: {
        mode: qrCfg.mode || PaymentMethodQrMode.DYNAMIC,
        hasStaticQr,
        staticQrUpdatedAt: qrCfg.staticQrUpdatedAt,
        staticQrSignedUrl
      },
      instructions: obj.instructions,
      isActive: Boolean(obj.isActive),
      createdAt: obj.createdAt,
      updatedAt: obj.updatedAt
    };
  }

  private static async validateTenantBranch(
    tenantId: Types.ObjectId,
    branchId?: string | null
  ): Promise<Types.ObjectId | null> {
    if (!branchId) return null;
    if (!Types.ObjectId.isValid(branchId)) {
      throw new ValidationError('Invalid branch ID format.', { field: 'branchId' });
    }
    const branch = await BranchModel.findOne({
      _id: new Types.ObjectId(branchId),
      tenantId
    });
    if (!branch) {
      throw new NotFoundError('Branch not found for this business.', ErrorCodes.RESOURCE_NOT_FOUND);
    }
    return branch._id;
  }

  public static async listMethods(
    tenantId: string | Types.ObjectId,
    query: ListPaymentMethodsQuery
  ): Promise<PaymentMethodDto[]> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (!query.includeInactive) {
      filter.isActive = true;
    }
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }

    const docs = await PaymentMethodModel.find(filter)
      .sort({ isActive: -1, branchId: 1, updatedAt: -1 })
      .populate('branchId', 'name');

    return docs.map((d) => this.serializeMethod(d));
  }

  public static async getMethodById(
    tenantId: string | Types.ObjectId,
    id: string
  ): Promise<IPaymentMethodConfig> {
    if (!Types.ObjectId.isValid(id)) {
      throw new ValidationError('Invalid payment method ID.');
    }
    const doc = await PaymentMethodModel.findOne({
      _id: new Types.ObjectId(id),
      tenantId: new Types.ObjectId(tenantId.toString())
    }).populate('branchId', 'name');

    if (!doc) {
      throw new NotFoundError('Payment method not found.', ErrorCodes.PAYMENT_METHOD_NOT_FOUND);
    }
    return doc;
  }

  public static async createMethod(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: CreatePaymentMethodInput
  ): Promise<PaymentMethodDto> {
    const tId = new Types.ObjectId(tenantId.toString());
    const tenant = await TenantModel.findById(tId);
    if (!tenant) {
      throw new NotFoundError('Business tenant not found.', ErrorCodes.TENANT_NOT_FOUND);
    }

    const validatedUpi = normalizeAndValidateUpiId(input.upiId);
    if (!validatedUpi) {
      throw new ValidationError('Please enter a valid UPI ID (e.g., business@okaxis).', {
        field: 'upiId'
      });
    }

    const resolvedBranchId = await this.validateTenantBranch(tId, input.branchId);
    const scopeKey = this.toScopeKey(resolvedBranchId);

    const existingActive = await PaymentMethodModel.findOne({
      tenantId: tId,
      methodType: input.methodType,
      scopeKey,
      isActive: true
    });

    if (input.isActive && existingActive) {
      if (input.replaceExistingActive) {
        existingActive.isActive = false;
        existingActive.updatedBy = userId;
        await existingActive.save();
      } else {
        throw new ConflictError(
          resolvedBranchId
            ? 'An active UPI configuration already exists for this branch. Edit it or enable replacement.'
            : 'An active business-wide default UPI configuration already exists. Edit it or enable replacement.',
          ErrorCodes.PAYMENT_METHOD_ALREADY_EXISTS
        );
      }
    }

    const displayName = sanitizePlainText(input.displayName, 120);
    const businessName = sanitizePlainText(input.businessName || tenant.name, 150);
    const instructions = input.instructions ? sanitizePlainText(input.instructions, 600) : undefined;

    if (!displayName || displayName.length < 2) {
      throw new ValidationError('Display name must be at least 2 characters.', {
        field: 'displayName'
      });
    }

    const created = await PaymentMethodModel.create({
      tenantId: tId,
      branchId: resolvedBranchId,
      scopeKey,
      methodType: input.methodType,
      upiId: validatedUpi,
      displayName,
      businessName,
      qrConfiguration: {
        mode: input.qrMode || PaymentMethodQrMode.DYNAMIC
      },
      instructions,
      isActive: input.isActive,
      createdBy: userId,
      updatedBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_METHOD_CREATED',
      resourceType: 'PaymentMethod',
      resourceId: created._id.toString(),
      metadata: {
        methodType: created.methodType,
        upiId: created.upiId,
        scopeKey: created.scopeKey,
        branchId: resolvedBranchId?.toString() || null,
        isActive: created.isActive
      }
    });

    const populated = await this.getMethodById(tId, created._id.toString());
    return this.serializeMethod(populated);
  }

  public static async updateMethod(
    tenantId: string | Types.ObjectId,
    id: string,
    userId: Types.ObjectId,
    input: UpdatePaymentMethodInput
  ): Promise<PaymentMethodDto> {
    const tId = new Types.ObjectId(tenantId.toString());
    const method = await this.getMethodById(tId, id);

    let nextBranchId = method.branchId ? new Types.ObjectId(String((method.branchId as any)._id || method.branchId)) : null;
    if (input.branchId !== undefined) {
      nextBranchId = await this.validateTenantBranch(tId, input.branchId);
    }
    const nextScopeKey = this.toScopeKey(nextBranchId);

    if (input.upiId !== undefined) {
      const validatedUpi = normalizeAndValidateUpiId(input.upiId);
      if (!validatedUpi) {
        throw new ValidationError('Please enter a valid UPI ID (e.g., business@okaxis).', {
          field: 'upiId'
        });
      }
      method.upiId = validatedUpi;
    }

    if (input.displayName !== undefined) {
      const cleaned = sanitizePlainText(input.displayName, 120);
      if (!cleaned || cleaned.length < 2) {
        throw new ValidationError('Display name must be at least 2 characters.', {
          field: 'displayName'
        });
      }
      method.displayName = cleaned;
    }

    if (input.businessName !== undefined) {
      const cleanedBiz = sanitizePlainText(input.businessName, 150);
      if (!cleanedBiz || cleanedBiz.length < 2) {
        throw new ValidationError('Business name must be at least 2 characters.', {
          field: 'businessName'
        });
      }
      method.businessName = cleanedBiz;
    }

    if (input.instructions !== undefined) {
      method.instructions = input.instructions ? sanitizePlainText(input.instructions, 600) : undefined;
    }

    if (input.qrMode !== undefined) {
      method.qrConfiguration.mode = input.qrMode;
    }

    const willBeActive = input.isActive !== undefined ? input.isActive : method.isActive;
    if (willBeActive) {
      const conflicting = await PaymentMethodModel.findOne({
        _id: { $ne: method._id },
        tenantId: tId,
        methodType: method.methodType,
        scopeKey: nextScopeKey,
        isActive: true
      });
      if (conflicting) {
        if (input.replaceExistingActive) {
          conflicting.isActive = false;
          conflicting.updatedBy = userId;
          await conflicting.save();
        } else {
          throw new ConflictError(
            'Another active UPI payment configuration already exists for this scope.',
            ErrorCodes.PAYMENT_METHOD_ALREADY_EXISTS
          );
        }
      }
    }

    method.branchId = nextBranchId;
    method.scopeKey = nextScopeKey;
    method.isActive = willBeActive;
    method.updatedBy = userId;
    await method.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_METHOD_UPDATED',
      resourceType: 'PaymentMethod',
      resourceId: method._id.toString(),
      metadata: {
        upiId: method.upiId,
        scopeKey: method.scopeKey,
        isActive: method.isActive,
        qrMode: method.qrConfiguration.mode
      }
    });

    const refreshed = await this.getMethodById(tId, method._id.toString());
    return this.serializeMethod(refreshed);
  }

  public static async uploadStaticQr(
    tenantId: string | Types.ObjectId,
    id: string,
    userId: Types.ObjectId,
    file: { buffer: Buffer; mimetype: string }
  ): Promise<PaymentMethodDto> {
    const tId = new Types.ObjectId(tenantId.toString());
    const method = await this.getMethodById(tId, id);

    const stored = await PrivateStorageService.saveImage({
      tenantId: tId.toString(),
      category: 'payment-qrs',
      buffer: file.buffer,
      declaredMime: file.mimetype
    });

    const previousKey = method.qrConfiguration?.staticQrStorageKey;
    method.qrConfiguration.staticQrStorageKey = stored.storageKey;
    method.qrConfiguration.staticQrMimeType = stored.mimeType;
    method.qrConfiguration.staticQrUpdatedAt = new Date();
    if (method.qrConfiguration.mode === PaymentMethodQrMode.DYNAMIC) {
      method.qrConfiguration.mode = PaymentMethodQrMode.BOTH;
    }
    method.updatedBy = userId;
    await method.save();

    if (previousKey && previousKey !== stored.storageKey) {
      await PrivateStorageService.deleteFileQuietly(previousKey);
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_METHOD_QR_UPLOADED',
      resourceType: 'PaymentMethod',
      resourceId: method._id.toString(),
      metadata: {
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        qrMode: method.qrConfiguration.mode
      }
    });

    const refreshed = await this.getMethodById(tId, method._id.toString());
    return this.serializeMethod(refreshed);
  }

  public static async deactivateMethod(
    tenantId: string | Types.ObjectId,
    id: string,
    userId: Types.ObjectId
  ): Promise<PaymentMethodDto> {
    const tId = new Types.ObjectId(tenantId.toString());
    const method = await this.getMethodById(tId, id);

    if (method.isActive) {
      method.isActive = false;
      method.updatedBy = userId;
      await method.save();

      await AuditService.log({
        actorId: userId,
        actorType: 'USER',
        tenantId: tId,
        action: 'PAYMENT_METHOD_DEACTIVATED',
        resourceType: 'PaymentMethod',
        resourceId: method._id.toString(),
        metadata: {
          scopeKey: method.scopeKey,
          upiId: method.upiId
        }
      });
    }

    const refreshed = await this.getMethodById(tId, method._id.toString());
    return this.serializeMethod(refreshed);
  }

  /**
   * Resolves the active payment method for a branch with strict tenant boundary,
   * falling back ONLY to that same tenant's active business-wide default.
   */
  public static async resolveActiveMethodForBranch(
    tenantId: string | Types.ObjectId,
    branchId?: string | Types.ObjectId | null
  ): Promise<IPaymentMethodConfig | null> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (branchId) {
      const branchSpecific = await PaymentMethodModel.findOne({
        tenantId: tId,
        methodType: PaymentMethodConfigType.MANUAL_UPI,
        scopeKey: branchId.toString(),
        isActive: true
      });
      if (branchSpecific) {
        return branchSpecific;
      }
    }

    return PaymentMethodModel.findOne({
      tenantId: tId,
      methodType: PaymentMethodConfigType.MANUAL_UPI,
      scopeKey: 'DEFAULT',
      isActive: true
    });
  }
}

