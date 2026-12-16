import { Schema, model, Document, Types } from 'mongoose';

export interface IPaymentCounter extends Document {
  tenantId: Types.ObjectId;
  period: string; // e.g. "2026"
  type: 'PAYMENT' | 'RECEIPT' | 'PAYMENT_REQUEST';
  seq: number;
}

const paymentCounterSchema = new Schema<IPaymentCounter>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    period: {
      type: String,
      required: true
    },
    type: {
      type: String,
      required: true,
      enum: ['PAYMENT', 'RECEIPT', 'PAYMENT_REQUEST']
    },
    seq: {
      type: Number,
      default: 0
    }
  },
  {
    timestamps: true
  }
);

paymentCounterSchema.index({ tenantId: 1, period: 1, type: 1 }, { unique: true });

export const PaymentCounterModel = model<IPaymentCounter>('PaymentCounter', paymentCounterSchema);

