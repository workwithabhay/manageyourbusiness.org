import { Schema, model, Document, Types } from 'mongoose';
import { CustomChargeType, CustomChargeStatus } from '../../shared/enums/customCharge.enum';

export interface ICustomCharge extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  name: string;
  description?: string;
  amount: number; // Integer minor units (e.g. paise)
  currency: string;
  type: CustomChargeType;
  status: CustomChargeStatus;
  isTaxable: boolean;
  applicableBranchIds: Types.ObjectId[];
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const customChargeSchema = new Schema<ICustomCharge>(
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
    description: {
      type: String,
      trim: true
    },
    amount: {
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
    type: {
      type: String,
      enum: Object.values(CustomChargeType),
      required: true
    },
    status: {
      type: String,
      enum: Object.values(CustomChargeStatus),
      default: CustomChargeStatus.ACTIVE,
      index: true
    },
    isTaxable: {
      type: Boolean,
      default: false
    },
    applicableBranchIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Branch'
      }
    ],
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
customChargeSchema.index({ tenantId: 1, status: 1 });
customChargeSchema.index({ tenantId: 1, createdAt: -1 });

export const CustomChargeModel = model<ICustomCharge>(
  'CustomCharge',
  customChargeSchema
);

