import { Schema, model, Document, Types } from 'mongoose';
import { BusinessCategory } from '../../shared/enums/tenantStatus.enum';
import { ITenantAddress } from '../tenants/tenant.model';

export interface IPendingRegistration extends Document {
  _id: Types.ObjectId;
  email: string;
  name: string;
  phone?: string;
  businessName: string;
  businessCategory: BusinessCategory;
  address: ITenantAddress;
  description?: string;
  expiresAt: Date;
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

const pendingRegistrationSchema = new Schema<IPendingRegistration>(
  {
    email: {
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
    phone: {
      type: String,
      trim: true
    },
    businessName: {
      type: String,
      required: true,
      trim: true
    },
    businessCategory: {
      type: String,
      enum: Object.values(BusinessCategory),
      required: true
    },
    address: {
      type: tenantAddressSchema,
      required: true
    },
    description: {
      type: String,
      trim: true
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expireAfterSeconds: 0 } // TTL index automatically cleans up abandoned registrations after 24h
    }
  },
  {
    timestamps: true
  }
);

export const PendingRegistrationModel = model<IPendingRegistration>(
  'PendingRegistration',
  pendingRegistrationSchema
);

