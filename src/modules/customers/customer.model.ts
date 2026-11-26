import { Schema, model, Document, Types } from 'mongoose';
import { CustomerStatus, Gender, RegistrationSource } from '../../shared/enums/customerStatus.enum';

export interface ICustomerAddress {
  street?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface ICustomerEmergencyContact {
  name?: string;
  phone?: string;
  relation?: string;
}

export interface IDefaulterHistoryEntry {
  status: boolean;
  reason: string;
  timestamp: Date;
  changedBy?: Types.ObjectId | 'SYSTEM';
}

export interface ICustomer extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  customerCode: string;
  firstName: string;
  lastName?: string;
  fullName: string;
  email?: string;
  normalizedEmail?: string;
  phone: string;
  normalizedPhone: string;
  countryCallingCode: string;
  gender?: Gender;
  dateOfBirth?: Date;
  address?: ICustomerAddress;
  emergencyContact?: ICustomerEmergencyContact;
  customFields: Record<string, unknown>;
  status: CustomerStatus;
  isDefaulter: boolean;
  defaulterSince?: Date;
  defaulterReason?: string;
  defaulterHistory?: IDefaulterHistoryEntry[];
  registrationSource: RegistrationSource;
  registrationFormId?: Types.ObjectId;
  registrationFormVersion?: number;
  userId?: Types.ObjectId;
  registeredAt: Date;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const customerSchema = new Schema<ICustomer>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch'
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      index: true
    },
    customerCode: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    firstName: {
      type: String,
      required: true,
      trim: true
    },
    lastName: {
      type: String,
      trim: true,
      default: ''
    },
    fullName: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      trim: true
    },
    normalizedEmail: {
      type: String,
      trim: true,
      lowercase: true
    },
    phone: {
      type: String,
      required: true,
      trim: true
    },
    normalizedPhone: {
      type: String,
      required: true,
      trim: true
    },
    countryCallingCode: {
      type: String,
      default: '+91',
      trim: true
    },
    gender: {
      type: String,
      enum: Object.values(Gender)
    },
    dateOfBirth: {
      type: Date
    },
    address: {
      street: { type: String, trim: true },
      city: { type: String, trim: true },
      state: { type: String, trim: true },
      postalCode: { type: String, trim: true },
      country: { type: String, trim: true, default: 'India' }
    },
    emergencyContact: {
      name: { type: String, trim: true },
      phone: { type: String, trim: true },
      relation: { type: String, trim: true }
    },
    customFields: {
      type: Schema.Types.Mixed,
      default: {}
    },
    status: {
      type: String,
      enum: Object.values(CustomerStatus),
      default: CustomerStatus.ACTIVE
    },
    isDefaulter: {
      type: Boolean,
      default: false,
      index: true
    },
    defaulterSince: {
      type: Date
    },
    defaulterReason: {
      type: String,
      trim: true
    },
    defaulterHistory: [
      {
        status: { type: Boolean, required: true },
        reason: { type: String, required: true },
        timestamp: { type: Date, default: Date.now },
        changedBy: { type: Schema.Types.Mixed }
      }
    ],
    registrationSource: {
      type: String,
      enum: Object.values(RegistrationSource),
      default: RegistrationSource.MANUAL
    },
    registrationFormId: {
      type: Schema.Types.ObjectId,
      ref: 'RegistrationForm'
    },
    registrationFormVersion: {
      type: Number
    },
    registeredAt: {
      type: Date,
      default: Date.now
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    archivedAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    minimize: false
  }
);

// Indexes
customerSchema.index({ tenantId: 1, customerCode: 1 }, { unique: true });
customerSchema.index({ tenantId: 1, createdAt: -1 });
customerSchema.index({ tenantId: 1, status: 1, createdAt: -1 });
customerSchema.index({ tenantId: 1, normalizedPhone: 1 }, { unique: true });
customerSchema.index({ tenantId: 1, normalizedEmail: 1 }, { sparse: true });
customerSchema.index({ tenantId: 1, branchId: 1 });
customerSchema.index({ tenantId: 1, isDefaulter: 1 });

export const CustomerModel = model<ICustomer>('Customer', customerSchema);

