import { Schema, model, Document, Types } from 'mongoose';
import { PaymentMethod, PaymentStatus, PaymentGatewayProviderName } from '../../shared/enums/payment.enum';

export interface IPaymentInvoiceAllocation {
  invoiceId: Types.ObjectId;
  invoiceNumber: string;
  amount: number; // Integer minor units (paise)
}

export interface IPaymentGatewayData {
  provider: PaymentGatewayProviderName;
  orderId?: string;
  paymentId?: string;
  signature?: string;
  status?: string;
  rawResponse?: Record<string, unknown>;
}

export interface IPaymentRefund {
  refundId: string;
  amount: number; // Integer minor units (paise)
  reason: string;
  status: string;
  processedAt: Date;
  processedBy: Types.ObjectId | 'SYSTEM';
}

export interface IPayment extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  customerId: Types.ObjectId;
  paymentNumber: string; // PAY-YYYY-XXXXXX
  invoiceAllocations: IPaymentInvoiceAllocation[];
  totalAmount: number; // Integer minor units (paise)
  currency: string;
  method: PaymentMethod;
  status: PaymentStatus;
  paymentDate: Date;
  reference?: string;
  gateway?: IPaymentGatewayData;
  receiptId?: Types.ObjectId;
  receiptNumber?: string;
  refunds: IPaymentRefund[];
  refundedAmount: number; // Integer minor units (paise)
  recordedBy: Types.ObjectId | 'SYSTEM';
  notes?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch'
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    paymentNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    invoiceAllocations: [
      {
        invoiceId: {
          type: Schema.Types.ObjectId,
          ref: 'Invoice',
          required: true
        },
        invoiceNumber: {
          type: String,
          required: true,
          trim: true
        },
        amount: {
          type: Number,
          required: true,
          min: 1
        }
      }
    ],
    totalAmount: {
      type: Number,
      required: true,
      min: 1
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    method: {
      type: String,
      enum: Object.values(PaymentMethod),
      required: true
    },
    status: {
      type: String,
      enum: Object.values(PaymentStatus),
      default: PaymentStatus.PENDING,
      index: true
    },
    paymentDate: {
      type: Date,
      default: Date.now
    },
    reference: {
      type: String,
      trim: true
    },
    gateway: {
      provider: {
        type: String,
        enum: Object.values(PaymentGatewayProviderName)
      },
      orderId: { type: String, trim: true },
      paymentId: { type: String, trim: true },
      signature: { type: String, trim: true },
      status: { type: String, trim: true },
      rawResponse: { type: Schema.Types.Mixed }
    },
    receiptId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentReceipt'
    },
    receiptNumber: {
      type: String,
      trim: true
    },
    refunds: [
      {
        refundId: { type: String, required: true },
        amount: { type: Number, required: true, min: 1 },
        reason: { type: String, required: true },
        status: { type: String, required: true, default: 'SUCCESS' },
        processedAt: { type: Date, default: Date.now },
        processedBy: { type: Schema.Types.Mixed, required: true }
      }
    ],
    refundedAmount: {
      type: Number,
      default: 0,
      min: 0
    },
    recordedBy: {
      type: Schema.Types.Mixed,
      required: true
    },
    notes: {
      type: String,
      trim: true
    },
    idempotencyKey: {
      type: String,
      trim: true
    }
  },
  {
    timestamps: true
  }
);

// Indexes
paymentSchema.index({ tenantId: 1, paymentNumber: 1 }, { unique: true });
paymentSchema.index({ tenantId: 1, customerId: 1, paymentDate: -1 });
paymentSchema.index({ tenantId: 1, status: 1, paymentDate: -1 });
paymentSchema.index(
  { tenantId: 1, 'gateway.orderId': 1 },
  { partialFilterExpression: { 'gateway.orderId': { $type: 'string' } } }
);
paymentSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const PaymentModel = model<IPayment>('Payment', paymentSchema);

