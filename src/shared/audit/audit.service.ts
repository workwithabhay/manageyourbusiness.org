import { Types } from 'mongoose';
import { AuditLogModel } from './auditLog.model';
import { logger } from '../../observability/logger';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export interface AuditLogParams {
  actorId?: Types.ObjectId | string;
  actorType: 'USER' | 'SUPER_ADMIN' | 'SYSTEM' | 'ANONYMOUS';
  tenantId?: Types.ObjectId | string;
  action: string;
  resourceType: string;
  resourceId?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  strict?: boolean; // When true, audit failure throws AppError and aborts operation
}

export class AuditService {
  /**
   * Records an audit event safely, redacting any sensitive secrets or tokens.
   * For platform administrative actions or strict operations, audit persistence is guaranteed.
   */
  public static async log(params: AuditLogParams): Promise<void> {
    const isStrict = params.strict || params.actorType === 'SUPER_ADMIN';

    try {
      // Redact sensitive keys from metadata
      const safeMetadata = params.metadata ? this.redactSensitive(params.metadata) : {};

      await AuditLogModel.create({
        actorId: params.actorId ? new Types.ObjectId(String(params.actorId)) : undefined,
        actorType: params.actorType,
        tenantId: params.tenantId ? new Types.ObjectId(String(params.tenantId)) : undefined,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId,
        requestId: params.requestId,
        metadata: safeMetadata,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent
      });
    } catch (err: unknown) {
      logger.error({ err, action: params.action, actorType: params.actorType }, 'Failed to write audit log to database');

      if (isStrict) {
        throw new AppError(
          500,
          'Critical administrative audit recording failed. Operation aborted for compliance.',
          ErrorCodes.INTERNAL_SERVER_ERROR,
          err instanceof Error ? err.message : null
        );
      }
    }
  }

  private static redactSensitive(obj: Record<string, unknown>): Record<string, unknown> {
    const sensitiveKeys = [
      'password',
      'otp',
      'token',
      'refreshToken',
      'accessToken',
      'secret',
      'latitude',
      'longitude',
      'coordinates'
    ];
    const cleaned: Record<string, unknown> = {};

    for (const [key, val] of Object.entries(obj)) {
      if (sensitiveKeys.some((s) => key.toLowerCase().includes(s))) {
        cleaned[key] = '[REDACTED]';
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        cleaned[key] = this.redactSensitive(val as Record<string, unknown>);
      } else {
        cleaned[key] = val;
      }
    }
    return cleaned;
  }
}
