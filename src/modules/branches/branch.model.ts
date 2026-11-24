import { Schema, model, Document, Types } from 'mongoose';

export interface IBranchAddress {
  street?: string;
  city?: string;
  state?: string;
  pinCode?: string;
  country?: string;
}

export interface IBranch extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  name: string;
  isDefault: boolean;
  address?: IBranchAddress;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: Date;
  updatedAt: Date;
}

const branchAddressSchema = new Schema<IBranchAddress>(
  {
    street: { type: String, trim: true },
    city: { type: String, trim: true },
    state: { type: String, trim: true },
    pinCode: { type: String, trim: true },
    country: { type: String, default: 'India', trim: true }
  },
  { _id: false }
);

const branchSchema = new Schema<IBranch>(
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
      trim: true,
      minlength: 2,
      maxlength: 100
    },
    isDefault: {
      type: Boolean,
      default: false
    },
    address: {
      type: branchAddressSchema
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'INACTIVE'],
      default: 'ACTIVE'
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

branchSchema.index({ tenantId: 1, name: 1 });
branchSchema.index({ tenantId: 1, isDefault: 1 });

export const BranchModel = model<IBranch>('Branch', branchSchema);

