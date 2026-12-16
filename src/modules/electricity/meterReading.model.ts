import { Schema, model, Document, Types } from 'mongoose';
import { MeterReadingStatus } from '../../shared/enums/payment.enum';

export interface IMeterReadingCorrection {
  previousReading: number;
  currentReading: number;
  correctedPreviousReading: number;
  correctedCurrentReading: number;
  reason: string;
  correctedBy: Types.ObjectId;
  correctedAt: Date;
}

export interface IMeterReading extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId?: Types.ObjectId;
  customerId: Types.ObjectId;
  meterId?: Types.ObjectId;
  meterIdentifier: string;
  previousReading: number;
  currentReading: number;
  consumptionUnits: number;
  ratePerUnitPaise: number; // Integer minor units (paise)
  fixedChargePaise: number;
  totalAmountPaise: number; // Integer minor units (paise)
  currency: string;
  readingDate: Date;
  photoUrl?: string;
  status: MeterReadingStatus;
  invoiceId?: Types.ObjectId;
  recordedBy: Types.ObjectId;
  confirmedBy?: Types.ObjectId;
  confirmedAt?: Date;
  notes?: string;
  correctionHistory: IMeterReadingCorrection[];
  createdAt: Date;
  updatedAt: Date;
}

const meterReadingSchema = new Schema<IMeterReading>(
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
    meterId: {
      type: Schema.Types.ObjectId,
      ref: 'ElectricityMeter',
      index: true
    },
    meterIdentifier: {
      type: String,
      required: true,
      trim: true
    },
    previousReading: {
      type: Number,
      required: true,
      min: 0
    },
    currentReading: {
      type: Number,
      required: true,
      min: 0
    },
    consumptionUnits: {
      type: Number,
      required: true,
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
    totalAmountPaise: {
      type: Number,
      required: true,
      min: 0
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true
    },
    readingDate: {
      type: Date,
      required: true,
      default: Date.now
    },
    photoUrl: {
      type: String,
      trim: true
    },
    status: {
      type: String,
      enum: Object.values(MeterReadingStatus),
      default: MeterReadingStatus.DRAFT,
      index: true
    },
    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: 'Invoice'
    },
    recordedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    confirmedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    confirmedAt: {
      type: Date
    },
    notes: {
      type: String,
      trim: true
    },
    correctionHistory: [
      {
        previousReading: { type: Number, required: true },
        currentReading: { type: Number, required: true },
        correctedPreviousReading: { type: Number, required: true },
        correctedCurrentReading: { type: Number, required: true },
        reason: { type: String, required: true, trim: true },
        correctedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        correctedAt: { type: Date, default: Date.now }
      }
    ]
  },
  {
    timestamps: true
  }
);

meterReadingSchema.index({ tenantId: 1, customerId: 1, readingDate: -1 });
meterReadingSchema.index({ tenantId: 1, status: 1 });

export const MeterReadingModel = model<IMeterReading>('MeterReading', meterReadingSchema);

