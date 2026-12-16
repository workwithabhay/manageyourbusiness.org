import { Schema, model, Document, Types } from 'mongoose';
import { PaymentProofStatus } from '../../shared/enums/payment.enum';
import { AllowedImageMime } from '../../shared/storage/privateStorage.service';

export interface IPaymentProof extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  paymentRequestId: Types.ObjectId;
  customerId: Types.ObjectId;
  invoiceId: Types.ObjectId;
  branchId?: Types.ObjectId | null;
  paymentMethodId?: Types.ObjectId | null;
  screenshotStorageKey: string;
  screenshotMimeType: AllowedImageMime;
  screenshotSizeBytes: number;
  expectedAmountPaise: number;
  submittedAmountPaise: number;
  utrReference?: string;
  customerNote?: string;
  status: PaymentProofStatus;
  rejectionReason?: string;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  approvedAmountPaise?: number;
  paymentId?: Types.ObjectId;
  receiptId?: Types.ObjectId;
  resubmittedFromProofId?: Types.ObjectId;
  idempotencyKey?: string;
  submittedAt: Date;
  submissionMeta?: {
    ipAddress?: string;
    userAgent?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const paymentProofSchema = new Schema<IPaymentProof>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    paymentRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerPaymentRequest',
      required: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      default: null
    },
    paymentMethodId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentMethod',
      default: null
    },
    screenshotStorageKey: {
      type: String,
      required: true,
      trim: true
    },
    screenshotMimeType: {
      type: String,
      enum: ['image/jpeg', 'image/png', 'image/webp'],
      required: true
    },
    screenshotSizeBytes: {
      type: Number,
      required: true,
      min: 1
    },
    expectedAmountPaise: {
      type: Number,
      required: true,
      min: 1
    },
    submittedAmountPaise: {
      type: Number,
      required: true,
      min: 1
    },
    utrReference: {
      type: String,
      trim: true,
      maxlength: 100
    },
    customerNote: {
      type: String,
      trim: true,
      maxlength: 400
    },
    status: {
      type: String,
      enum: Object.values(PaymentProofStatus),
      default: PaymentProofStatus.PENDING_REVIEW,
      index: true
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    reviewedAt: {
      type: Date
    },
    approvedAmountPaise: {
      type: Number,
      min: 1
    },
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment'
    },
    receiptId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentReceipt'
    },
    resubmittedFromProofId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentProof'
    },
    idempotencyKey: {
      type: String,
      trim: true
    },
    submittedAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    submissionMeta: {
      ipAddress: { type: String, trim: true },
      userAgent: { type: String, trim: true }
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.screenshotStorageKey;
        return ret;
      }
    }
  }
);

paymentProofSchema.index({ tenantId: 1, status: 1, submittedAt: -1 });
paymentProofSchema.index({ tenantId: 1, invoiceId: 1, submittedAt: -1 });
paymentProofSchema.index({ tenantId: 1, customerId: 1, submittedAt: -1 });

paymentProofSchema.index({ paymentRequestId: 1, submittedAt: -1 });

// Prevent multiple concurrent pending/under-review proofs for the same payment request
paymentProofSchema.index(
  { paymentRequestId: 1 },
  {
    name: 'uniq_active_proof_per_request',
    unique: true,
    partialFilterExpression: {
      status: { $in: [PaymentProofStatus.PENDING_REVIEW, PaymentProofStatus.UNDER_REVIEW] }
    }
  }
);

paymentProofSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);

export const PaymentProofModel = model<IPaymentProof>('PaymentProof', paymentProofSchema);

