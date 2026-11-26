import { Schema, model, Document, Types } from 'mongoose';
import { CustomerReminderMilestone } from '../../shared/enums/payment.enum';

export interface ICustomerPaymentReminderClaim extends Document {
  tenantId: Types.ObjectId;
  customerId: Types.ObjectId;
  invoiceId: Types.ObjectId;
  milestone: CustomerReminderMilestone;
  channel: string;
  status: 'CLAIMED' | 'SENT' | 'FAILED';
  claimedAt: Date;
  sentAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const customerPaymentReminderClaimSchema = new Schema<ICustomerPaymentReminderClaim>(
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
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice',
      required: true,
      index: true
    },
    milestone: {
      type: String,
      enum: Object.values(CustomerReminderMilestone),
      required: true
    },
    channel: {
      type: String,
      default: 'EMAIL'
    },
    status: {
      type: String,
      enum: ['CLAIMED', 'SENT', 'FAILED'],
      default: 'CLAIMED',
      index: true
    },
    claimedAt: {
      type: Date,
      default: Date.now
    },
    sentAt: {
      type: Date
    },
    error: {
      type: String
    }
  },
  {
    timestamps: true
  }
);

customerPaymentReminderClaimSchema.index(
  { tenantId: 1, invoiceId: 1, milestone: 1 },
  { unique: true }
);

export const CustomerPaymentReminderClaimModel = model<ICustomerPaymentReminderClaim>(
  'CustomerPaymentReminderClaim',
  customerPaymentReminderClaimSchema
);

