import { Schema, model, Document, Types } from 'mongoose';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface ITenantMembership extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tenantId: Types.ObjectId;
  role: TenantRole;
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
  joinedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const tenantMembershipSchema = new Schema<ITenantMembership>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    role: {
      type: String,
      enum: Object.values(TenantRole),
      default: TenantRole.OWNER,
      required: true
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'INVITED', 'SUSPENDED'],
      default: 'ACTIVE',
      index: true
    },
    joinedAt: {
      type: Date,
      default: Date.now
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

// Compound Unique Index: A user can have at most one membership record per tenant
tenantMembershipSchema.index({ userId: 1, tenantId: 1 }, { unique: true });
tenantMembershipSchema.index({ tenantId: 1, role: 1 });

export const TenantMembershipModel = model<ITenantMembership>(
  'TenantMembership',
  tenantMembershipSchema
);

