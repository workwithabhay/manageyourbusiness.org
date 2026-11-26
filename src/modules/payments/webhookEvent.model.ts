import { Schema, model, Document, Types } from 'mongoose';

export interface IWebhookEvent extends Document {
  provider: string;
  eventId: string;
  eventType: string;
  paymentId?: string;
  orderId?: string;
  tenantId?: Types.ObjectId;
  status: string;
  processedAt: Date;
  payload?: any;
  createdAt: Date;
  updatedAt: Date;
}

const webhookEventSchema = new Schema<IWebhookEvent>(
  {
    provider: {
      type: String,
      required: true,
      index: true
    },
    eventId: {
      type: String,
      required: true,
      trim: true
    },
    eventType: {
      type: String,
      required: true,
      trim: true
    },
    paymentId: {
      type: String,
      trim: true
    },
    orderId: {
      type: String,
      trim: true
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant'
    },
    status: {
      type: String,
      default: 'PROCESSED'
    },
    processedAt: {
      type: Date,
      default: Date.now
    },
    payload: {
      type: Schema.Types.Mixed
    }
  },
  {
    timestamps: true
  }
);

webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });

export const WebhookEventModel = model<IWebhookEvent>('WebhookEvent', webhookEventSchema);

