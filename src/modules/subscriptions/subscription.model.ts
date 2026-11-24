import { Schema, model, Document, Types } from 'mongoose';
import { PlanType, SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';

export interface ISaasSubscription extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  planId: string;
  planType: PlanType;
  status: SubscriptionStatus;
  startDate: Date;
  endDate: Date;
  trialEndsAt?: Date;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  autoRenew: boolean;
  remindersSent: string[]; // e.g. ['7_DAYS', '3_DAYS', '1_DAY', '0_DAY']
  createdAt: Date;
  updatedAt: Date;
}

const saasSubscriptionSchema = new Schema<ISaasSubscription>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    planId: {
      type: String,
      required: true,
      trim: true
    },
    planType: {
      type: String,
      enum: Object.values(PlanType),
      required: true,
      default: PlanType.TRIAL
    },
    status: {
      type: String,
      enum: Object.values(SubscriptionStatus),
      default: SubscriptionStatus.TRIAL,
      index: true
    },
    startDate: {
      type: Date,
      required: true
    },
    endDate: {
      type: Date,
      required: true
    },
    trialEndsAt: {
      type: Date
    },
    currentPeriodStart: {
      type: Date,
      required: true
    },
    currentPeriodEnd: {
      type: Date,
      required: true,
      index: true
    },
    autoRenew: {
      type: Boolean,
      default: false
    },
    remindersSent: {
      type: [String],
      default: []
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        return ret;
      }
    }
  }
);

saasSubscriptionSchema.index({ tenantId: 1, status: 1 });
saasSubscriptionSchema.index({ currentPeriodEnd: 1, status: 1 });

export const SaasSubscriptionModel = model<ISaasSubscription>(
  'SaasSubscription',
  saasSubscriptionSchema
);

