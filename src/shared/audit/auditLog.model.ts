import { Schema, model, Document, Types } from 'mongoose';

export interface IAuditLog extends Document {
  _id: Types.ObjectId;
  actorId?: Types.ObjectId;
  actorType: 'USER' | 'SUPER_ADMIN' | 'SYSTEM' | 'ANONYMOUS';
  tenantId?: Types.ObjectId;
  action: string;
  resourceType: string;
  resourceId?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true
    },
    actorType: {
      type: String,
      enum: ['USER', 'SUPER_ADMIN', 'SYSTEM', 'ANONYMOUS'],
      required: true,
      default: 'ANONYMOUS'
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      index: true
    },
    action: {
      type: String,
      required: true,
      trim: true,
      index: true
    },
    resourceType: {
      type: String,
      required: true,
      trim: true
    },
    resourceId: {
      type: String,
      trim: true
    },
    requestId: {
      type: String,
      trim: true
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: () => ({})
    },
    ipAddress: {
      type: String,
      trim: true
    },
    userAgent: {
      type: String,
      trim: true
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

auditLogSchema.index({ tenantId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ actorType: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
// Retention policy: automatically purge audit logs older than 365 days
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export const AuditLogModel = model<IAuditLog>('AuditLog', auditLogSchema);

