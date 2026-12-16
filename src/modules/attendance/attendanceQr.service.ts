import crypto from 'crypto';
import { Types } from 'mongoose';
import { AttendanceQrModel, IAttendanceQr } from './attendanceQr.model';
import { BranchModel } from '../branches/branch.model';
import { AttendanceQrStatus } from '../../shared/enums/attendance.enum';
import { NotFoundError, ValidationError, AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { CreateQrInput, RotateQrInput } from './attendance.validation';

export interface ISafeAttendanceQrResponse {
  _id: string;
  tenantId: string;
  branchId: string;
  branchName?: string;
  name: string;
  code: string;
  mode: 'PRINTED' | 'DYNAMIC';
  status: AttendanceQrStatus;
  expiresAt?: Date;
  rotatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IQrGenerationResult {
  qr: ISafeAttendanceQrResponse;
  qrToken: string; // Plaintext 64-character token for rendering QR
}

export class AttendanceQrService {
  /**
   * Generates a cryptographically secure 32-byte hex token and its SHA-256 hash.
   */
  private static generateTokenPair(): { rawToken: string; tokenHash: string } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { rawToken, tokenHash };
  }

  /**
   * Hashes a raw token for lookup.
   */
  public static hashToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
  }

  /**
   * Creates a new active QR code for a branch, or rotates an existing active one.
   * Atomic and prevents multiple active QR codes per branch.
   */
  public static async createOrGetActiveQr(
    tenantId: string | Types.ObjectId,
    branchId: string,
    userId: Types.ObjectId,
    input?: CreateQrInput
  ): Promise<IQrGenerationResult> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(branchId)) {
      throw new ValidationError('Invalid branch ID format.');
    }
    const bId = new Types.ObjectId(branchId);

    const branch = await BranchModel.findOne({ _id: bId, tenantId: tId });
    if (!branch) {
      throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    // Deactivate/Rotate any existing active QR code for this branch
    await AttendanceQrModel.updateMany(
      { tenantId: tId, branchId: bId, status: AttendanceQrStatus.ACTIVE },
      {
        $set: {
          status: AttendanceQrStatus.ROTATED,
          rotatedAt: new Date(),
          lastRotatedBy: userId,
          updatedBy: userId
        }
      }
    );

    const { rawToken, tokenHash } = this.generateTokenPair();
    const branchPrefix = branch.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'BR';
    const code = `QR-${branchPrefix}-${Date.now().toString(36).toUpperCase()}`;

    const qrDoc = await AttendanceQrModel.create({
      tenantId: tId,
      branchId: bId,
      name: input?.name || `${branch.name} - Attendance QR`,
      code,
      mode: input?.mode || 'PRINTED',
      tokenHash,
      status: AttendanceQrStatus.ACTIVE,
      expiresAt: input?.expiresAt ? new Date(input.expiresAt) : undefined,
      createdBy: userId,
      updatedBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_QR_CREATED',
      resourceType: 'AttendanceQr',
      resourceId: qrDoc._id.toString(),
      metadata: {
        branchId: bId.toString(),
        qrCode: code,
        name: qrDoc.name
      }
    });

    return {
      qr: {
        _id: qrDoc._id.toString(),
        tenantId: qrDoc.tenantId.toString(),
        branchId: qrDoc.branchId.toString(),
        branchName: branch.name,
        name: qrDoc.name,
        code: qrDoc.code,
        mode: qrDoc.mode || 'PRINTED',
        status: qrDoc.status,
        expiresAt: qrDoc.expiresAt,
        rotatedAt: qrDoc.rotatedAt,
        createdAt: qrDoc.createdAt,
        updatedAt: qrDoc.updatedAt
      },
      qrToken: rawToken
    };
  }

  /**
   * Rotates an existing QR code: immediately invalidates old token and returns new token.
   */
  public static async rotateQr(
    tenantId: string | Types.ObjectId,
    qrId: string,
    userId: Types.ObjectId,
    input?: RotateQrInput
  ): Promise<IQrGenerationResult> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(qrId)) {
      throw new ValidationError('Invalid QR ID format.');
    }

    const existingQr = await AttendanceQrModel.findOne({ _id: new Types.ObjectId(qrId), tenantId: tId });
    if (!existingQr) {
      throw new NotFoundError('Attendance QR not found.', ErrorCodes.ATTENDANCE_QR_NOT_FOUND);
    }

    // Mark previous QR as ROTATED
    existingQr.status = AttendanceQrStatus.ROTATED;
    existingQr.rotatedAt = new Date();
    existingQr.lastRotatedBy = userId;
    existingQr.updatedBy = userId;
    await existingQr.save();

    const branch = await BranchModel.findOne({ _id: existingQr.branchId, tenantId: tId });
    const { rawToken, tokenHash } = this.generateTokenPair();
    const branchPrefix = branch ? branch.name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() : 'BR';
    const code = `QR-${branchPrefix}-${Date.now().toString(36).toUpperCase()}`;

    const newQr = await AttendanceQrModel.create({
      tenantId: tId,
      branchId: existingQr.branchId,
      name: input?.name || existingQr.name,
      code,
      mode: input?.mode || existingQr.mode || 'PRINTED',
      tokenHash,
      status: AttendanceQrStatus.ACTIVE,
      expiresAt: input?.expiresAt ? new Date(input.expiresAt) : existingQr.expiresAt,
      createdBy: userId,
      updatedBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_QR_ROTATED',
      resourceType: 'AttendanceQr',
      resourceId: newQr._id.toString(),
      metadata: {
        previousQrId: existingQr._id.toString(),
        newQrCode: code
      }
    });

    return {
      qr: {
        _id: newQr._id.toString(),
        tenantId: newQr.tenantId.toString(),
        branchId: newQr.branchId.toString(),
        branchName: branch?.name,
        name: newQr.name,
        code: newQr.code,
        mode: newQr.mode || 'PRINTED',
        status: newQr.status,
        expiresAt: newQr.expiresAt,
        rotatedAt: newQr.rotatedAt,
        createdAt: newQr.createdAt,
        updatedAt: newQr.updatedAt
      },
      qrToken: rawToken
    };
  }

  /**
   * Deactivates a QR code.
   */
  public static async deactivateQr(
    tenantId: string | Types.ObjectId,
    qrId: string,
    userId: Types.ObjectId
  ): Promise<ISafeAttendanceQrResponse> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(qrId)) {
      throw new ValidationError('Invalid QR ID format.');
    }

    const qr = await AttendanceQrModel.findOne({ _id: new Types.ObjectId(qrId), tenantId: tId });
    if (!qr) {
      throw new NotFoundError('Attendance QR not found.', ErrorCodes.ATTENDANCE_QR_NOT_FOUND);
    }

    qr.status = AttendanceQrStatus.INACTIVE;
    qr.deactivatedAt = new Date();
    qr.deactivatedBy = userId;
    qr.updatedBy = userId;
    await qr.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_QR_DEACTIVATED',
      resourceType: 'AttendanceQr',
      resourceId: qr._id.toString(),
      metadata: {
        branchId: qr.branchId.toString(),
        code: qr.code
      }
    });

    return {
      _id: qr._id.toString(),
      tenantId: qr.tenantId.toString(),
      branchId: qr.branchId.toString(),
      name: qr.name,
      code: qr.code,
      mode: qr.mode || 'PRINTED',
      status: qr.status,
      expiresAt: qr.expiresAt,
      rotatedAt: qr.rotatedAt,
      createdAt: qr.createdAt,
      updatedAt: qr.updatedAt
    };
  }

  /**
   * Lists QR configurations for a tenant (optionally filtered by branch).
   */
  public static async listQrs(
    tenantId: string | Types.ObjectId,
    branchId?: string
  ): Promise<ISafeAttendanceQrResponse[]> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (branchId && Types.ObjectId.isValid(branchId)) {
      filter.branchId = new Types.ObjectId(branchId);
    }

    const qrs = await AttendanceQrModel.find(filter)
      .sort({ createdAt: -1 })
      .populate('branchId', 'name isDefault');

    return qrs.map((q) => ({
      _id: q._id.toString(),
      tenantId: q.tenantId.toString(),
      branchId: q.branchId._id ? q.branchId._id.toString() : q.branchId.toString(),
      branchName: (q.branchId as any)?.name,
      name: q.name,
      code: q.code,
      mode: q.mode || 'PRINTED',
      status: q.status,
      expiresAt: q.expiresAt,
      rotatedAt: q.rotatedAt,
      createdAt: q.createdAt,
      updatedAt: q.updatedAt
    }));
  }

  /**
   * Gets a single QR configuration by ID.
   */
  public static async getQrById(
    tenantId: string | Types.ObjectId,
    qrId: string
  ): Promise<ISafeAttendanceQrResponse> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(qrId)) {
      throw new ValidationError('Invalid QR ID format.');
    }

    const qr = await AttendanceQrModel.findOne({ _id: new Types.ObjectId(qrId), tenantId: tId })
      .populate('branchId', 'name isDefault');

    if (!qr) {
      throw new NotFoundError('Attendance QR not found.', ErrorCodes.ATTENDANCE_QR_NOT_FOUND);
    }

    return {
      _id: qr._id.toString(),
      tenantId: qr.tenantId.toString(),
      branchId: qr.branchId._id ? qr.branchId._id.toString() : qr.branchId.toString(),
      branchName: (qr.branchId as any)?.name,
      name: qr.name,
      code: qr.code,
      mode: qr.mode || 'PRINTED',
      status: qr.status,
      expiresAt: qr.expiresAt,
      rotatedAt: qr.rotatedAt,
      createdAt: qr.createdAt,
      updatedAt: qr.updatedAt
    };
  }

  /**
   * Validates a raw QR token string and returns the active QR record.
   */
  public static async verifyQrToken(rawToken: string): Promise<IAttendanceQr> {
    if (!rawToken || typeof rawToken !== 'string' || rawToken.trim().length < 10) {
      throw new AppError(400, 'Valid attendance QR token is required.', ErrorCodes.ATTENDANCE_QR_INVALID_TOKEN);
    }

    const tokenHash = this.hashToken(rawToken);
    const qr = await AttendanceQrModel.findOne({ tokenHash });

    if (!qr) {
      throw new AppError(
        404,
        'Attendance QR code is invalid or does not exist.',
        ErrorCodes.ATTENDANCE_QR_NOT_FOUND
      );
    }

    if (qr.status !== AttendanceQrStatus.ACTIVE) {
      throw new AppError(
        400,
        `Attendance QR code is not active (status: ${qr.status}). Please scan the latest QR displayed at the branch.`,
        ErrorCodes.ATTENDANCE_QR_INACTIVE
      );
    }

    if (qr.expiresAt && qr.expiresAt.getTime() < Date.now()) {
      throw new AppError(
        400,
        'Attendance QR code has expired. Please ask staff to refresh the QR display.',
        ErrorCodes.ATTENDANCE_QR_EXPIRED
      );
    }

    return qr;
  }

  /**
   * Validates a scanned QR token for an authenticated tenant user (customer or staff)
   * and returns safe branch + geofence policy metadata without exposing tokenHash.
   */
  public static async validateQrForCustomer(
    tenantId: string | Types.ObjectId,
    rawToken: string
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const qr = await this.verifyQrToken(rawToken);

    if (!qr.tenantId.equals(tId)) {
      throw new AppError(
        403,
        'The scanned QR code belongs to a different organization.',
        ErrorCodes.CROSS_TENANT_ACCESS_DENIED
      );
    }

    const branch = await BranchModel.findOne({ _id: qr.branchId, tenantId: tId });
    if (!branch || branch.status !== 'ACTIVE') {
      throw new NotFoundError('Branch not found or inactive.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    const coordinatesConfigured =
      typeof branch.geofence?.latitude === 'number' &&
      typeof branch.geofence?.longitude === 'number';

    return {
      valid: true,
      qr: {
        _id: qr._id.toString(),
        name: qr.name,
        code: qr.code,
        mode: qr.mode || 'PRINTED',
        status: qr.status,
        expiresAt: qr.expiresAt
      },
      branch: {
        _id: branch._id.toString(),
        name: branch.name,
        isDefault: branch.isDefault,
        locationPolicy: branch.geofence?.locationPolicy,
        locationVerificationEnabled: branch.geofence?.locationVerificationEnabled ?? true,
        geofenceRadiusMeters: branch.geofence?.geofenceRadiusMeters ?? 150,
        maximumAllowedAccuracyMeters: branch.geofence?.maximumAllowedAccuracyMeters ?? 100,
        coordinatesConfigured
      }
    };
  }

  /**
   * Public QR validation for passwordless customer scanner (derives tenant from QR).
   */
  public static async verifyQrForPublic(rawToken: string) {
    const qr = await this.verifyQrToken(rawToken);
    const branch = await BranchModel.findOne({ _id: qr.branchId, tenantId: qr.tenantId });
    if (!branch || branch.status !== 'ACTIVE') {
      throw new NotFoundError('Branch not found or inactive.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    const coordinatesConfigured =
      typeof branch.geofence?.latitude === 'number' &&
      typeof branch.geofence?.longitude === 'number';

    return {
      valid: true,
      qr: {
        _id: qr._id.toString(),
        name: qr.name,
        code: qr.code,
        mode: qr.mode || 'PRINTED',
        status: qr.status,
        expiresAt: qr.expiresAt
      },
      branch: {
        _id: branch._id.toString(),
        name: branch.name,
        isDefault: branch.isDefault,
        locationPolicy: branch.geofence?.locationPolicy,
        locationVerificationEnabled: branch.geofence?.locationVerificationEnabled ?? true,
        geofenceRadiusMeters: branch.geofence?.geofenceRadiusMeters ?? 150,
        maximumAllowedAccuracyMeters: branch.geofence?.maximumAllowedAccuracyMeters ?? 100,
        coordinatesConfigured
      }
    };
  }
}

