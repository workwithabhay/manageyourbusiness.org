import { Schema, model, Document, Types } from 'mongoose';
import { PaymentMethod, PaymentReceiptStatus } from '../../shared/enums/payment.enum';

export interface IPaymentReceiptBusinessSnapshot {
  name: string;
  category: string;
  address?: any;
  contactEmail?: string;
  contactPhone?: string;
  logoUrl?: string;
}

export interface IPaymentReceiptCustomerSnapshot {
  customerCode: string;
  fullName: string;
  email?: string;
  phone: string;
  address?: any;
}

export interface IPaymentReceiptDetails {
  paymentNumber: string;
  totalAmount: number; // Integer minor units (paise)
  currency: string;
  method: PaymentMethod;
  paymentDate: Date;
  reference?: string;
}

export interface IPaymentReceiptAllocation {
  invoiceId: Types.ObjectId;
  invoiceNumber: string;
  allocatedAmount: number; // Integer minor units (paise)
  remainingInvoiceBalance: number; // Integer minor units (paise)
}

export interface IPaymentReceipt extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  customerId: Types.ObjectId;
  paymentId: Types.ObjectId;
  receiptNumber: string; // REC-YYYY-XXXXXX
  businessSnapshot: IPaymentReceiptBusinessSnapshot;
  customerSnapshot: IPaymentReceiptCustomerSnapshot;
  paymentDetails: IPaymentReceiptDetails;
  allocations: IPaymentReceiptAllocation[];
  status: PaymentReceiptStatus;
  issuedAt: Date;
  issuedBy: Types.ObjectId | 'SYSTEM';
  cancellationReason?: string;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const paymentReceiptSchema = new Schema<IPaymentReceipt>(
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
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      required: true,
      unique: true
    },
    receiptNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    businessSnapshot: {
      name: { type: String, required: true },
      category: { type: String, required: true },
      address: { type: Schema.Types.Mixed },
      contactEmail: { type: String },
      contactPhone: { type: String },
      logoUrl: { type: String }
    },
    customerSnapshot: {
      customerCode: { type: String, required: true },
      fullName: { type: String, required: true },
      email: { type: String },
      phone: { type: String, required: true },
      address: { type: Schema.Types.Mixed }
    },
    paymentDetails: {
      paymentNumber: { type: String, required: true },
      totalAmount: { type: Number, required: true, min: 1 },
      currency: { type: String, default: 'INR' },
      method: { type: String, enum: Object.values(PaymentMethod), required: true },
      paymentDate: { type: Date, required: true },
      reference: { type: String }
    },
    allocations: [
      {
        invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice', required: true },
        invoiceNumber: { type: String, required: true },
        allocatedAmount: { type: Number, required: true },
        remainingInvoiceBalance: { type: Number, required: true }
      }
    ],
    status: {
      type: String,
      enum: Object.values(PaymentReceiptStatus),
      default: PaymentReceiptStatus.ISSUED,
      index: true
    },
    issuedAt: {
      type: Date,
      default: Date.now
    },
    issuedBy: {
      type: Schema.Types.Mixed,
      required: true
    },
    cancellationReason: {
      type: String,
      trim: true
    },
    cancelledAt: {
      type: Date
    },
    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    }
  },
  {
    timestamps: true
  }
);

paymentReceiptSchema.index({ tenantId: 1, receiptNumber: 1 }, { unique: true });
paymentReceiptSchema.index({ tenantId: 1, customerId: 1, issuedAt: -1 });

export const PaymentReceiptModel = model<IPaymentReceipt>('PaymentReceipt', paymentReceiptSchema);

