import { Schema, model, Document, Types } from 'mongoose';
import { CustomerMembershipStatus, DiscountType } from '../../shared/enums/customerMembership.enum';
import { PlanDurationUnit, BillingInterval } from '../../shared/enums/membershipPlan.enum';
import { CustomChargeType } from '../../shared/enums/customCharge.enum';

export interface IMembershipBillingPeriod {
  periodIndex: number;
  totalPeriods: number;
  startDate: Date;
  endDate: Date;
}

export interface IPlanSnapshot {
  name: string;
  duration: number;
  durationUnit: PlanDurationUnit;
  price: number;
  currency: string;
  billingInterval?: BillingInterval;
  category?: string;
  includedBenefits?: string[];
}

export interface IMembershipDiscount {
  type: DiscountType;
  value: number; // e.g. 500 minor units or 10 for 10%
  amount: number; // calculated discount in minor units
  reason?: string;
}

export interface IMembershipCustomChargeItem {
  chargeId?: Types.ObjectId;
  name: string;
  type: CustomChargeType;
  amount: number;
  currency: string;
}

export interface IMembershipHoldRecord {
  holdStartDate: Date;
  holdEndDate?: Date;
  reason?: string;
  daysOnHold?: number;
  heldBy: Types.ObjectId;
}

export interface IMembershipCancellation {
  cancelledAt?: Date;
  reason?: string;
  cancelledBy?: Types.ObjectId;
}

export interface ICustomerMembership extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  customerId: Types.ObjectId;
  branchId: Types.ObjectId;
  planId?: Types.ObjectId;
  planSnapshot: IPlanSnapshot;
  membershipNumber: string;
  category: string;
  startDate: Date;
  endDate: Date;
  basePrice: number;
  currency: string;
  discount?: IMembershipDiscount;
  customCharges: IMembershipCustomChargeItem[];
  totalAmount: number;
  status: CustomerMembershipStatus;
  billingInterval: BillingInterval;
  currentBillingPeriod: IMembershipBillingPeriod;
  holdHistory: IMembershipHoldRecord[];
  cancellation?: IMembershipCancellation;
  previousMembershipId?: Types.ObjectId;
  renewedToMembershipId?: Types.ObjectId;
  idempotencyKey?: string;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const customerMembershipSchema = new Schema<ICustomerMembership>(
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
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true
    },
    planId: {
      type: Schema.Types.ObjectId,
      ref: 'MembershipPlan'
    },
    planSnapshot: {
      name: { type: String, required: true },
      duration: { type: Number, required: true },
      durationUnit: { type: String, enum: Object.values(PlanDurationUnit), required: true },
      price: { type: Number, required: true },
      currency: { type: String, required: true, default: 'INR' },
      category: { type: String },
      includedBenefits: [{ type: String }]
    },
    membershipNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    category: {
      type: String,
      default: 'GENERAL',
      trim: true,
      uppercase: true
    },
    startDate: {
      type: Date,
      required: true
    },
    endDate: {
      type: Date,
      required: true
    },
    basePrice: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    discount: {
      type: { type: String, enum: Object.values(DiscountType) },
      value: { type: Number, min: 0 },
      amount: { type: Number, min: 0 },
      reason: { type: String, trim: true }
    },
    customCharges: [
      {
        chargeId: { type: Schema.Types.ObjectId, ref: 'CustomCharge' },
        name: { type: String, required: true },
        type: { type: String, enum: Object.values(CustomChargeType), required: true },
        amount: { type: Number, required: true, min: 0 },
        currency: { type: String, default: 'INR' }
      }
    ],
    totalAmount: {
      type: Number,
      required: true,
      min: 0
    },
    billingInterval: {
      type: String,
      enum: Object.values(BillingInterval),
      default: BillingInterval.ONCE
    },
    currentBillingPeriod: {
      periodIndex: { type: Number, default: 1 },
      totalPeriods: { type: Number, default: 1 },
      startDate: { type: Date },
      endDate: { type: Date }
    },
    status: {
      type: String,
      enum: Object.values(CustomerMembershipStatus),
      default: CustomerMembershipStatus.ACTIVE,
      index: true
    },
    holdHistory: [
      {
        holdStartDate: { type: Date, required: true },
        holdEndDate: { type: Date },
        reason: { type: String },
        daysOnHold: { type: Number },
        heldBy: { type: Schema.Types.ObjectId, ref: 'User' }
      }
    ],
    cancellation: {
      cancelledAt: { type: Date },
      reason: { type: String },
      cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' }
    },
    previousMembershipId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerMembership'
    },
    renewedToMembershipId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerMembership'
    },
    idempotencyKey: {
      type: String,
      trim: true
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
customerMembershipSchema.index({ tenantId: 1, membershipNumber: 1 }, { unique: true });
customerMembershipSchema.index({ tenantId: 1, customerId: 1, createdAt: -1 });
customerMembershipSchema.index({ tenantId: 1, status: 1, endDate: 1 });
customerMembershipSchema.index({ tenantId: 1, branchId: 1, status: 1 });
customerMembershipSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

export const CustomerMembershipModel = model<ICustomerMembership>(
  'CustomerMembership',
  customerMembershipSchema
);

