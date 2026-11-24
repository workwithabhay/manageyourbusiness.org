import { Types } from 'mongoose';
import { RegistrationFormModel } from './registrationForm.model';
import { RegistrationFormVersionModel } from './registrationFormVersion.model';
import { TenantModel } from '../tenants/tenant.model';
import { FormStatus } from '../../shared/enums/form.enum';
import { env } from '../../config/env';
import { CryptoUtil } from '../../shared/utils/crypto';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';

export interface IQrDetails {
  registrationUrl: string;
  publicToken: string;
  formId: string;
  formName: string;
  currentPublishedVersion: number;
  businessName: string;
  category: string;
}

export class QrService {
  /**
   * Get registration QR data for the tenant's active form
   */
  public static async getRegistrationQr(tenantId: string | Types.ObjectId): Promise<IQrDetails> {
    const tId = new Types.ObjectId(tenantId.toString());

    const [activeForm, tenant] = await Promise.all([
      RegistrationFormModel.findOne({ tenantId: tId, status: FormStatus.ACTIVE }),
      TenantModel.findById(tId)
    ]);

    if (!activeForm) {
      throw new AppError(
        404,
        'No active registration form found for this business. Please activate a published form first.',
        ErrorCodes.FORM_NOT_ACTIVE
      );
    }

    if (!tenant) {
      throw new AppError(404, 'Organization not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    // Ensure public token exists
    if (!activeForm.publicToken) {
      activeForm.publicToken = CryptoUtil.generatePublicToken();
      await activeForm.save();
    }

    const registrationUrl = `${env.FRONTEND_URL}/register/${activeForm.publicToken}`;

    return {
      registrationUrl,
      publicToken: activeForm.publicToken,
      formId: activeForm._id.toString(),
      formName: activeForm.name,
      currentPublishedVersion: activeForm.currentPublishedVersion,
      businessName: tenant.name,
      category: tenant.category
    };
  }

  /**
   * Rotate QR public token (Invalidates existing QR code and produces a fresh secure token)
   */
  public static async rotateQrToken(
    tenantId: string | Types.ObjectId,
    userId: string | Types.ObjectId,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IQrDetails> {
    const tId = new Types.ObjectId(tenantId.toString());

    const activeForm = await RegistrationFormModel.findOne({
      tenantId: tId,
      status: FormStatus.ACTIVE
    });

    if (!activeForm) {
      throw new AppError(
        404,
        'No active registration form found to rotate. Please activate a published form first.',
        ErrorCodes.FORM_NOT_ACTIVE
      );
    }

    const tenant = await TenantModel.findById(tId);
    if (!tenant) {
      throw new AppError(404, 'Organization not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    const oldToken = activeForm.publicToken;
    const newToken = CryptoUtil.generatePublicToken();

    activeForm.publicToken = newToken;
    activeForm.updatedBy = new Types.ObjectId(userId.toString());
    await activeForm.save();

    await AuditService.log({
      actorId: new Types.ObjectId(userId.toString()),
      actorType: 'USER',
      tenantId: tId,
      action: 'QR_TOKEN_ROTATED',
      resourceType: 'RegistrationForm',
      resourceId: activeForm._id.toString(),
      metadata: { formId: activeForm._id.toString() },
      requestId: metadata?.requestId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    const registrationUrl = `${env.FRONTEND_URL}/register/${newToken}`;

    return {
      registrationUrl,
      publicToken: newToken,
      formId: activeForm._id.toString(),
      formName: activeForm.name,
      currentPublishedVersion: activeForm.currentPublishedVersion,
      businessName: tenant.name,
      category: tenant.category
    };
  }
}
