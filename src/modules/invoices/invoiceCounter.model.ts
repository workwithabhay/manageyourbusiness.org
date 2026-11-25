import { Schema, model, Document, Types } from 'mongoose';

export interface IInvoiceCounter extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  period: string; // e.g. "2026"
  seq: number;
  createdAt: Date;
  updatedAt: Date;
}

const invoiceCounterSchema = new Schema<IInvoiceCounter>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    period: {
      type: String,
      required: true,
      trim: true
    },
    seq: {
      type: Number,
      default: 0,
      required: true
    }
  },
  {
    timestamps: true
  }
);

invoiceCounterSchema.index({ tenantId: 1, period: 1 }, { unique: true });

export const InvoiceCounterModel = model<IInvoiceCounter>(
  'InvoiceCounter',
  invoiceCounterSchema
);

