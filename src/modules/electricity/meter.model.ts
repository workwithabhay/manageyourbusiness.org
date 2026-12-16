import { Schema, model, Document, Types } from 'mongoose';

export enum MeterType {
  SUB_METER = 'SUB_METER',
  MAIN_METER = 'MAIN_METER',
  SINGLE_PHASE = 'SINGLE_PHASE',
  THREE_PHASE = 'THREE_PHASE'
}

export enum MeterStatus {
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE'
}

export interface IElectricityMeter extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  customerId: Types.ObjectId;
  meterIdentifier: string;
  meterType: MeterType;
  unitLabel?: string;
  installationDate: Date;
  initialReading: number;
  lastReading: number;
  ratePerUnitPaise: number;
  fixedChargePaise: number;
  currency: string;
  status: MeterStatus;
  notes?: string;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const electricityMeterSchema = new Schema<IElectricityMeter>(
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
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    meterIdentifier: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    meterType: {
      type: String,
      enum: Object.values(MeterType),
      default: MeterType.SUB_METER
    },
    unitLabel: {
      type: String,
      trim: true
    },
    installationDate: {
      type: Date,
      default: Date.now
    },
    initialReading: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    lastReading: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    ratePerUnitPaise: {
      type: Number,
      required: true,
      min: 0
    },
    fixedChargePaise: {
      type: Number,
      default: 0,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    status: {
      type: String,
      enum: Object.values(MeterStatus),
      default: MeterStatus.ACTIVE,
      index: true
    },
    notes: {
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

electricityMeterSchema.index({ tenantId: 1, meterIdentifier: 1 }, { unique: true });
electricityMeterSchema.index({ tenantId: 1, status: 1, createdAt: -1 });

export const ElectricityMeterModel = model<IElectricityMeter>(
  'ElectricityMeter',
  electricityMeterSchema
);

