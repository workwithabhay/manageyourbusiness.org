import { Schema, model, Document, Types } from 'mongoose';

export interface ISubscriptionEvent extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  eventType: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const subscriptionEventSchema = new Schema<ISubscriptionEvent>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: 'SaasSubscription',
      required: true,
      index: true
    },
    eventType: {
      type: String,
      required: true,
      trim: true
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: () => ({})
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

subscriptionEventSchema.index({ tenantId: 1, createdAt: -1 });

export const SubscriptionEventModel = model<ISubscriptionEvent>(
  'SubscriptionEvent',
  subscriptionEventSchema
);

