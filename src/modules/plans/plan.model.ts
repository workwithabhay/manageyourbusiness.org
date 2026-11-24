import { Schema, model, Document, Types } from 'mongoose';
import { PlanId } from '../../shared/enums/subscriptionStatus.enum';

export interface IPlanEntitlements {
  maxMembers?: number;
  maxBranches?: number;
  customBranding?: boolean;
  analyticsAccess?: boolean;
  prioritySupport?: boolean;
  [key: string]: unknown;
}

export interface ISaasPlan extends Document {
  _id: Types.ObjectId;
  planId: string;
  name: string;
  description: string;
  amountPaise: number; // Stored in paise (integer)
  currency: string;
  durationDays: number;
  features: string[];
  entitlements: IPlanEntitlements;
  isActive: boolean;
  displayOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const saasPlanSchema = new Schema<ISaasPlan>(
  {
    planId: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      required: true,
      trim: true
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'amountPaise must be an integer'
      }
    },
    currency: {
      type: String,
      default: 'INR',
      trim: true
    },
    durationDays: {
      type: Number,
      required: true,
      min: 1
    },
    features: {
      type: [String],
      default: []
    },
    entitlements: {
      type: Schema.Types.Mixed,
      default: () => ({})
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    displayOrder: {
      type: Number,
      default: 0,
      index: true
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

export const SaasPlanModel = model<ISaasPlan>('SaasPlan', saasPlanSchema);
