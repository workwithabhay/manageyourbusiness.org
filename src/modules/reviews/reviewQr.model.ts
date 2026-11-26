import { Schema, model, Document, Types } from 'mongoose';
import { ReviewQrStatus } from '../../shared/enums/review.enum';

export interface IReviewQrTheme {
  primaryColor?: string;
  backgroundColor?: string;
  logoUrl?: string;
}

export interface IReviewQr extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  name: string;
  code: string;
  tokenHash: string;
  status: ReviewQrStatus;
  expiresAt?: Date;
  greeting?: string;
  description?: string;
  theme?: IReviewQrTheme;
  googleReviewUrl?: string;
  publicReviewEnabled: boolean;
  rotatedAt?: Date;
  lastRotatedBy?: Types.ObjectId;
  deactivatedAt?: Date;
  deactivatedBy?: Types.ObjectId;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const reviewQrThemeSchema = new Schema<IReviewQrTheme>(
  {
    primaryColor: {
      type: String,
      trim: true
    },
    backgroundColor: {
      type: String,
      trim: true
    },
    logoUrl: {
      type: String,
      trim: true
    }
  },
  { _id: false }
);

const reviewQrSchema = new Schema<IReviewQr>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      default: 'Main Review QR'
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    status: {
      type: String,
      enum: Object.values(ReviewQrStatus),
      default: ReviewQrStatus.ACTIVE,
      index: true
    },
    expiresAt: {
      type: Date
    },
    greeting: {
      type: String,
      trim: true,
      default: 'How was your experience with us today?'
    },
    description: {
      type: String,
      trim: true,
      default: 'We value your honest feedback to help us serve you better.'
    },
    theme: {
      type: reviewQrThemeSchema,
      default: () => ({})
    },
    googleReviewUrl: {
      type: String,
      trim: true
    },
    publicReviewEnabled: {
      type: Boolean,
      default: true
    },
    rotatedAt: {
      type: Date
    },
    lastRotatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    deactivatedAt: {
      type: Date
    },
    deactivatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.tokenHash; // NEVER expose tokenHash in JSON responses
        return ret;
      }
    }
  }
);

// Indexes
reviewQrSchema.index({ tenantId: 1, branchId: 1, status: 1 });
reviewQrSchema.index({ tenantId: 1, code: 1 }, { unique: true });
reviewQrSchema.index({ tenantId: 1, createdAt: -1 });

export const ReviewQrModel = model<IReviewQr>('ReviewQr', reviewQrSchema);

