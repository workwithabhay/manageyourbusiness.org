import { Schema, model, Document, Types } from 'mongoose';

export interface IReminderClaim extends Document {
  _id: Types.ObjectId;
  subscriptionId: Types.ObjectId;
  tenantId: Types.ObjectId;
  periodEnd: Date;
  milestone: string;
  status: 'CLAIMED' | 'SENT' | 'FAILED';
  claimedAt: Date;
  sentAt?: Date;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

const reminderClaimSchema = new Schema<IReminderClaim>(
  {
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: 'SaasSubscription',
      required: true,
      index: true
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true
    },
    periodEnd: {
      type: Date,
      required: true
    },
    milestone: {
      type: String,
      required: true,
      enum: ['7_DAY', '3_DAY', '1_DAY', '0_DAY']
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

// Compound Unique Constraint: Only ONE claim may ever exist per subscription per billing period per milestone
reminderClaimSchema.index(
  { subscriptionId: 1, periodEnd: 1, milestone: 1 },
  { unique: true }
);

// Retention policy: automatically purge old claims 180 days after creation
reminderClaimSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

export const ReminderClaimModel = model<IReminderClaim>(
  'ReminderClaim',
  reminderClaimSchema
);

