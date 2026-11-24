import { Schema, model, Document, Types } from 'mongoose';

export interface ISession extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tenantId?: Types.ObjectId | null;
  refreshTokenHash: string;
  previousTokenHashes?: string[];
  expiresAt: Date; // Absolute 24 hour session expiration
  isRevoked: boolean;
  revokedAt?: Date;
  revocationReason?: string;
  userAgent?: string;
  ipAddress?: string;
  lastActiveAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true
    },
    refreshTokenHash: {
      type: String,
      required: true,
      index: true
    },
    previousTokenHashes: {
      type: [String],
      default: []
    },
    expiresAt: {
      type: Date,
      required: true
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true
    },
    revokedAt: {
      type: Date
    },
    revocationReason: {
      type: String
    },
    userAgent: {
      type: String
    },
    ipAddress: {
      type: String
    },
    lastActiveAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

sessionSchema.index({ userId: 1, isRevoked: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export const SessionModel = model<ISession>('Session', sessionSchema);
