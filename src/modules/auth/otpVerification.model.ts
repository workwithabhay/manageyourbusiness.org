import { Schema, model, Document, Types } from 'mongoose';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';

export interface IOtpVerification extends Document {
  _id: Types.ObjectId;
  email: string;
  otpHash: string;
  purpose: OtpPurpose;
  expiresAt: Date;
  resendCooldownUntil: Date;
  attempts: number;
  isUsed: boolean;
  usedAt?: Date;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const otpVerificationSchema = new Schema<IOtpVerification>(
  {
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true
    },
    otpHash: {
      type: String,
      required: true
    },
    purpose: {
      type: String,
      enum: Object.values(OtpPurpose),
      required: true,
      index: true
    },
    expiresAt: {
      type: Date,
      required: true
    },
    resendCooldownUntil: {
      type: Date,
      required: true
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
      max: 10
    },
    isUsed: {
      type: Boolean,
      default: false,
      index: true
    },
    usedAt: {
      type: Date
    },
    ipAddress: {
      type: String
    },
    userAgent: {
      type: String
    }
  },
  {
    timestamps: true
  }
);

otpVerificationSchema.index({ email: 1, purpose: 1, isUsed: 1 });
// Background cleanup index for documents that expired over 24 hours ago
otpVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export const OtpVerificationModel = model<IOtpVerification>(
  'OtpVerification',
  otpVerificationSchema
);
