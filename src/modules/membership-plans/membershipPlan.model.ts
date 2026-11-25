import { Schema, model, Document, Types } from 'mongoose';
import { PlanDurationUnit, PlanStatus, BillingInterval } from '../../shared/enums/membershipPlan.enum';

export interface IMembershipPlan extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  name: string;
  code?: string;
  description?: string;
  category?: string;
  duration: number;
  durationUnit: PlanDurationUnit;
  price: number; // Integer minor units (e.g. paise)
  currency: string;
  billingInterval: BillingInterval;
  includedBenefits: string[];
  applicableBranchIds: Types.ObjectId[];
  status: PlanStatus;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const membershipPlanSchema = new Schema<IMembershipPlan>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    code: {
      type: String,
      trim: true,
      uppercase: true
    },
    description: {
      type: String,
      trim: true
    },
    category: {
      type: String,
      trim: true,
      uppercase: true
    },
    duration: {
      type: Number,
      required: true,
      min: 1
    },
    durationUnit: {
      type: String,
      enum: Object.values(PlanDurationUnit),
      required: true
    },
    price: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      trim: true
    },
    billingInterval: {
      type: String,
      enum: Object.values(BillingInterval),
      default: BillingInterval.ONCE
    },
    includedBenefits: [
      {
        type: String,
        trim: true
      }
    ],
    applicableBranchIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Branch'
      }
    ],
    status: {
      type: String,
      enum: Object.values(PlanStatus),
      default: PlanStatus.ACTIVE,
      index: true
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
membershipPlanSchema.index({ tenantId: 1, status: 1 });
membershipPlanSchema.index({ tenantId: 1, createdAt: -1 });
membershipPlanSchema.index({ tenantId: 1, name: 1 });

export const MembershipPlanModel = model<IMembershipPlan>(
  'MembershipPlan',
  membershipPlanSchema
);

