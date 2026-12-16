import { Schema, model, Document, Types } from 'mongoose';

export type CustomerDeviceStatus = 'ACTIVE' | 'BLOCKED' | 'REVOKED';

export interface ICustomerDevice extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  customerId: Types.ObjectId;
  deviceUuid: string;
  deviceTokenHash: string;
  status: CustomerDeviceStatus;
  registeredAt: Date;
  lastUsedAt?: Date;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  revokeReason?: string;
  replacedByDeviceId?: Types.ObjectId;
  deviceLabel?: string;
  metadata?: {
    userAgent?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const customerDeviceSchema = new Schema<ICustomerDevice>(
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
    deviceUuid: {
      type: String,
      required: true,
      trim: true,
      maxlength: 128
    },
    deviceTokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    status: {
      type: String,
      enum: ['ACTIVE', 'BLOCKED', 'REVOKED'],
      default: 'ACTIVE',
      index: true
    },
    registeredAt: {
      type: Date,
      required: true,
      default: () => new Date()
    },
    lastUsedAt: {
      type: Date
    },
    revokedAt: {
      type: Date
    },
    revokedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    revokeReason: {
      type: String,
      trim: true,
      maxlength: 300
    },
    replacedByDeviceId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerDevice'
    },
    deviceLabel: {
      type: String,
      trim: true,
      maxlength: 120
    },
    metadata: {
      userAgent: { type: String, trim: true, maxlength: 300 }
    }
  },
  {
    collection: 'customer_devices',
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.deviceTokenHash; // Never expose credential hash
        return ret;
      }
    }
  }
);

customerDeviceSchema.index({ tenantId: 1, customerId: 1, status: 1 });
customerDeviceSchema.index({ deviceTokenHash: 1, status: 1 });
customerDeviceSchema.index({ tenantId: 1, deviceUuid: 1, status: 1 });

export const CustomerDeviceModel = model<ICustomerDevice>('CustomerDevice', customerDeviceSchema);

// Short-lived single-use enrollment/replacement code issued by staff at reception
export interface IDeviceEnrollmentCode extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  customerId: Types.ObjectId;
  codeHash: string;
  replaceExisting: boolean;
  expiresAt: Date;
  usedAt?: Date;
  createdBy: Types.ObjectId;
  createdAt: Date;
}

const deviceEnrollmentCodeSchema = new Schema<IDeviceEnrollmentCode>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    codeHash: { type: String, required: true, unique: true, index: true },
    replaceExisting: { type: Boolean, default: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    usedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
  },
  {
    collection: 'device_enrollment_codes',
    timestamps: true
  }
);

export const DeviceEnrollmentCodeModel = model<IDeviceEnrollmentCode>(
  'DeviceEnrollmentCode',
  deviceEnrollmentCodeSchema
);

