import { Schema, model, Document, Types } from 'mongoose';
import { PaymentRequestStatus } from '../../shared/enums/payment.enum';

export interface ICustomerPaymentRequest extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  customerId: Types.ObjectId;
  branchId?: Types.ObjectId | null;
  invoiceId: Types.ObjectId;
  paymentMethodId?: Types.ObjectId | null;
  requestNumber: string; // PAYREQ-YYYY-XXXXXX
  tokenHash: string; // SHA-256 hex digest; raw token is never persisted
  requestedAmountPaise: number;
  outstandingAmountAtCreationPaise: number;
  description: string;
  status: PaymentRequestStatus;
  expiresAt: Date;
  sentAt?: Date;
  lastEmailSentAt?: Date;
  emailSendCount: number;
  submittedAt?: Date;
  completedAt?: Date;
  revokedAt?: Date;
  revocationReason?: string;
  idempotencyKey?: string;
  createdBy: Types.ObjectId | 'SYSTEM';
  updatedBy: Types.ObjectId | 'SYSTEM';
  createdAt: Date;
  updatedAt: Date;
}

const customerPaymentRequestSchema = new Schema<ICustomerPaymentRequest>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      default: null
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
      index: true
    },
    paymentMethodId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentMethod',
      default: null
    },
    requestNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true
    },
    requestedAmountPaise: {
      type: Number,
      required: true,
      min: 1
    },
    outstandingAmountAtCreationPaise: {
      type: Number,
      required: true,
      min: 1
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300
    },
    status: {
      type: String,
      enum: Object.values(PaymentRequestStatus),
      default: PaymentRequestStatus.CREATED,
      index: true
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true
    },
    sentAt: { type: Date },
    lastEmailSentAt: { type: Date },
    emailSendCount: { type: Number, default: 0, min: 0 },
    submittedAt: { type: Date },
    completedAt: { type: Date },
    revokedAt: { type: Date },
    revocationReason: { type: String, trim: true, maxlength: 300 },
    idempotencyKey: {
      type: String,
      trim: true
    },
    createdBy: {
      type: Schema.Types.Mixed,
      required: true
    },
    updatedBy: {
      type: Schema.Types.Mixed,
      required: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.tokenHash;
        return ret;
      }
    }
  }
);

customerPaymentRequestSchema.index({ tenantId: 1, requestNumber: 1 }, { unique: true });
customerPaymentRequestSchema.index({ tenantId: 1, invoiceId: 1, status: 1 });
customerPaymentRequestSchema.index({ tenantId: 1, customerId: 1, createdAt: -1 });
customerPaymentRequestSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);

export const CustomerPaymentRequestModel = model<ICustomerPaymentRequest>(
  'CustomerPaymentRequest',
  customerPaymentRequestSchema
);

