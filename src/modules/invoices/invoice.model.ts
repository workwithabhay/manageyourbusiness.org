import { Schema, model, Document, Types } from 'mongoose';
import { InvoiceStatus, InvoiceLineItemType } from '../../shared/enums/invoice.enum';

export interface IInvoiceBusinessSnapshot {
  name: string;
  category: string;
  address?: any;
  logoUrl?: string;
  contactEmail?: string;
  contactPhone?: string;
}

export interface IInvoiceCustomerSnapshot {
  customerCode: string;
  fullName: string;
  email?: string;
  phone: string;
  address?: any;
}

export interface IInvoiceLineItem {
  description: string;
  type: InvoiceLineItemType;
  quantity: number;
  unitPrice: number; // Integer minor units
  totalPrice: number; // Integer minor units
  currency: string;
}

export interface IInvoiceVoidDetails {
  voidedAt: Date;
  reason: string;
  voidedBy: Types.ObjectId;
}

export interface IInvoiceBillingPeriod {
  periodIndex: number;
  totalPeriods: number;
  startDate: Date;
  endDate: Date;
}

export interface IInvoice extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  invoiceNumber: string;
  customerId: Types.ObjectId;
  membershipId?: Types.ObjectId;
  billingPeriod?: IInvoiceBillingPeriod;
  issueDate: Date;
  dueDate: Date;
  businessSnapshot: IInvoiceBusinessSnapshot;
  customerSnapshot: IInvoiceCustomerSnapshot;
  lineItems: IInvoiceLineItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  totalAmount: number;
  paidAmount: number;
  outstandingBalance: number;
  paidAt?: Date;
  lastPaymentDate?: Date;
  currency: string;
  status: InvoiceStatus;
  voidDetails?: IInvoiceVoidDetails;
  idempotencyKey?: string;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const invoiceSchema = new Schema<IInvoice>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    invoiceNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    membershipId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerMembership'
    },
    billingPeriod: {
      periodIndex: { type: Number },
      totalPeriods: { type: Number },
      startDate: { type: Date },
      endDate: { type: Date }
    },
    issueDate: {
      type: Date,
      required: true
    },
    dueDate: {
      type: Date,
      required: true
    },
    businessSnapshot: {
      name: { type: String, required: true },
      category: { type: String, required: true },
      address: { type: Schema.Types.Mixed },
      logoUrl: { type: String },
      contactEmail: { type: String },
      contactPhone: { type: String }
    },
    customerSnapshot: {
      customerCode: { type: String, required: true },
      fullName: { type: String, required: true },
      email: { type: String },
      phone: { type: String, required: true },
      address: { type: Schema.Types.Mixed }
    },
    lineItems: [
      {
        description: { type: String, required: true },
        type: { type: String, enum: Object.values(InvoiceLineItemType), required: true },
        quantity: { type: Number, required: true, default: 1 },
        unitPrice: { type: Number, required: true },
        totalPrice: { type: Number, required: true },
        currency: { type: String, default: 'INR' }
      }
    ],
    subtotal: {
      type: Number,
      required: true,
      min: 0
    },
    discountTotal: {
      type: Number,
      default: 0,
      min: 0
    },
    taxTotal: {
      type: Number,
      default: 0,
      min: 0
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0
    },
    paidAmount: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    outstandingBalance: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    paidAt: {
      type: Date
    },
    lastPaymentDate: {
      type: Date
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    status: {
      type: String,
      enum: Object.values(InvoiceStatus),
      default: InvoiceStatus.ISSUED,
      index: true
    },
    voidDetails: {
      voidedAt: { type: Date },
      reason: { type: String, trim: true },
      voidedBy: { type: Schema.Types.ObjectId, ref: 'User' }
    },
    idempotencyKey: {
      type: String,
      trim: true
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
    timestamps: true
  }
);

// Indexes
invoiceSchema.index({ tenantId: 1, invoiceNumber: 1 }, { unique: true });
invoiceSchema.index({ tenantId: 1, customerId: 1, issueDate: -1 });
invoiceSchema.index({ tenantId: 1, status: 1, dueDate: 1 });
invoiceSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
invoiceSchema.index(
  { tenantId: 1, membershipId: 1, 'billingPeriod.periodIndex': 1 },
  {
    unique: true,
    partialFilterExpression: {
      membershipId: { $exists: true },
      'billingPeriod.periodIndex': { $type: 'number' }
    }
  }
);

invoiceSchema.pre('save', function () {
  if (this.isModified('totalAmount') || this.isModified('paidAmount') || this.isNew) {
    if (this.paidAmount === undefined || this.paidAmount === null) {
      this.paidAmount = 0;
    }
    this.outstandingBalance = Math.max(0, this.totalAmount - this.paidAmount);

    if (this.status !== InvoiceStatus.VOID) {
      if (this.totalAmount > 0 && this.paidAmount >= this.totalAmount) {
        this.status = InvoiceStatus.PAID;
        if (!this.paidAt) {
          this.paidAt = new Date();
        }
      } else if (this.paidAmount > 0 && this.paidAmount < this.totalAmount) {
        this.status = InvoiceStatus.PARTIALLY_PAID;
        this.paidAt = undefined;
      } else if (this.paidAmount === 0) {
        this.status = InvoiceStatus.ISSUED;
        this.paidAt = undefined;
      }
    }
  }
});

// Query middleware to ensure direct updates cannot bypass financial reconciliation
invoiceSchema.pre(['updateOne', 'findOneAndUpdate'], function () {
  const update: any = this.getUpdate();
  if (!update) return;

  const setObj = update.$set || update;
  if (setObj.paidAmount !== undefined && setObj.totalAmount !== undefined) {
    setObj.outstandingBalance = Math.max(0, setObj.totalAmount - setObj.paidAmount);
    if (setObj.status !== InvoiceStatus.VOID) {
      if (setObj.totalAmount > 0 && setObj.paidAmount >= setObj.totalAmount) {
        setObj.status = InvoiceStatus.PAID;
      } else if (setObj.paidAmount > 0 && setObj.paidAmount < setObj.totalAmount) {
        setObj.status = InvoiceStatus.PARTIALLY_PAID;
      } else if (setObj.paidAmount === 0) {
        setObj.status = InvoiceStatus.ISSUED;
      }
    }
  }
});

export const InvoiceModel = model<IInvoice>('Invoice', invoiceSchema);

