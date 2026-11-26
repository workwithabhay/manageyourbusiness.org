import { Schema, model, Document, Types } from 'mongoose';
import { FeedbackStatus, FeedbackSource } from '../../shared/enums/review.enum';

export interface IReviewFeedback extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  reviewQrId?: Types.ObjectId;
  customerId?: Types.ObjectId;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  rating: number; // 1 to 5 integer
  feedbackText?: string;
  tags?: string[];
  feedbackStatus: FeedbackStatus;
  source: FeedbackSource;
  publicReviewLinkShown: boolean;
  idempotencyKey?: string;
  submittedAt: Date;
  resolvedAt?: Date;
  resolvedBy?: Types.ObjectId;
  resolutionNotes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reviewFeedbackSchema = new Schema<IReviewFeedback>(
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
    reviewQrId: {
      type: Schema.Types.ObjectId,
      ref: 'ReviewQr',
      index: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      index: true
    },
    customerName: {
      type: String,
      trim: true,
      default: 'Anonymous'
    },
    customerEmail: {
      type: String,
      trim: true,
      lowercase: true
    },
    customerPhone: {
      type: String,
      trim: true
    },
    rating: {
      type: Number,
      required: true,
      min: 1,
      max: 5,
      validate: {
        validator: Number.isInteger,
        message: 'Rating must be an integer between 1 and 5'
      },
      index: true
    },
    feedbackText: {
      type: String,
      trim: true,
      maxlength: 2000
    },
    tags: [
      {
        type: String,
        trim: true
      }
    ],
    feedbackStatus: {
      type: String,
      enum: Object.values(FeedbackStatus),
      default: FeedbackStatus.NEW,
      index: true
    },
    source: {
      type: String,
      enum: Object.values(FeedbackSource),
      default: FeedbackSource.PUBLIC_QR
    },
    publicReviewLinkShown: {
      type: Boolean,
      default: true,
      required: true
    },
    idempotencyKey: {
      type: String,
      trim: true
    },
    submittedAt: {
      type: Date,
      default: Date.now
    },
    resolvedAt: {
      type: Date
    },
    resolvedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    resolutionNotes: {
      type: String,
      trim: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        return ret;
      }
    }
  }
);

// Indexes
reviewFeedbackSchema.index({ tenantId: 1, createdAt: -1 });
reviewFeedbackSchema.index({ tenantId: 1, rating: 1 });
reviewFeedbackSchema.index({ tenantId: 1, feedbackStatus: 1 });
reviewFeedbackSchema.index({ tenantId: 1, branchId: 1, createdAt: -1 });
reviewFeedbackSchema.index({ tenantId: 1, customerId: 1 });

// Idempotency unique partial index
reviewFeedbackSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);

export const ReviewFeedbackModel = model<IReviewFeedback>('ReviewFeedback', reviewFeedbackSchema);

