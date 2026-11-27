import { Schema, model, Document, Types } from 'mongoose';
import { BusinessCategory, TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { TenantAttendancePolicy } from '../../shared/enums/attendance.enum';

export interface ITenantAddress {
  street?: string;
  city: string;
  state: string;
  pinCode: string;
  country: string;
  timezone: string;
}

export interface ITenantSuspension {
  isSuspended: boolean;
  reason?: string;
  suspendedAt?: Date;
  suspendedBy?: Types.ObjectId;
  reactivatedAt?: Date;
}

export interface ITenant extends Document {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  category: BusinessCategory;
  ownerUserId: Types.ObjectId;
  status: TenantStatus;
  suspension: ITenantSuspension;
  address: ITenantAddress;
  logoUrl?: string;
  description?: string;
  activeFormId?: Types.ObjectId;
  attendancePolicy?: TenantAttendancePolicy;
  createdAt: Date;
  updatedAt: Date;
}

const tenantAddressSchema = new Schema<ITenantAddress>(
  {
    street: { type: String, trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true },
    pinCode: { type: String, required: true, trim: true },
    country: { type: String, required: true, default: 'India', trim: true },
    timezone: { type: String, required: true, default: 'Asia/Kolkata', trim: true }
  },
  { _id: false }
);

const tenantSuspensionSchema = new Schema<ITenantSuspension>(
  {
    isSuspended: { type: Boolean, default: false },
    reason: { type: String, trim: true },
    suspendedAt: { type: Date },
    suspendedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reactivatedAt: { type: Date }
  },
  { _id: false }
);

const tenantSchema = new Schema<ITenant>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 150
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    category: {
      type: String,
      enum: Object.values(BusinessCategory),
      required: true,
      index: true
    },
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: Object.values(TenantStatus),
      default: TenantStatus.ACTIVE,
      index: true
    },
    suspension: {
      type: tenantSuspensionSchema,
      default: () => ({ isSuspended: false })
    },
    address: {
      type: tenantAddressSchema,
      required: true
    },
    logoUrl: { type: String, trim: true },
    description: { type: String, trim: true, maxlength: 1000 },
    activeFormId: { type: Schema.Types.ObjectId, ref: 'RegistrationForm' },
    attendancePolicy: {
      type: String,
      enum: Object.values(TenantAttendancePolicy),
      default: TenantAttendancePolicy.REQUIRE_ACTIVE_MEMBERSHIP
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

tenantSchema.index({ status: 1, category: 1 });
tenantSchema.index({ createdAt: -1 });
tenantSchema.index({ status: 1, createdAt: -1 });

export const TenantModel = model<ITenant>('Tenant', tenantSchema);

