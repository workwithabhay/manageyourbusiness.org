import { Schema, model, Document, Types } from 'mongoose';

export interface IEmailDeliveryLog extends Document {
  _id: Types.ObjectId;
  recipient: string;
  template: string;
  provider: 'gmail' | 'zepto' | 'mock';
  deliveryStatus: 'QUEUED' | 'ACCEPTED' | 'FAILED' | 'DELIVERED';
  providerMessageId?: string;
  attemptCount: number;
  errorDetails?: string;
  createdAt: Date;
  updatedAt: Date;
}

const emailDeliveryLogSchema = new Schema<IEmailDeliveryLog>(
  {
    recipient: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true
    },
    template: {
      type: String,
      required: true,
      trim: true
    },
    provider: {
      type: String,
      enum: ['gmail', 'zepto', 'mock'],
      required: true
    },
    deliveryStatus: {
      type: String,
      enum: ['QUEUED', 'ACCEPTED', 'FAILED', 'DELIVERED'],
      default: 'QUEUED',
      index: true
    },
    providerMessageId: {
      type: String,
      trim: true
    },
    attemptCount: {
      type: Number,
      default: 1
    },
    errorDetails: {
      type: String
    }
  },
  {
    timestamps: true
  }
);

emailDeliveryLogSchema.index({ recipient: 1, createdAt: -1 });
// Retention policy: automatically purge email delivery logs older than 90 days
emailDeliveryLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const EmailDeliveryLogModel = model<IEmailDeliveryLog>(
  'EmailDeliveryLog',
  emailDeliveryLogSchema
);

