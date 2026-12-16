import { Schema, model, Document, Types } from 'mongoose';
import {
  AttendanceStatus,
  AttendanceMethod,
  LocationVerificationStatus
} from '../../shared/enums/attendance.enum';

export interface ILocationCoords {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface ILocationVerification {
  verified: boolean;
  distanceMeters?: number;
  accuracyMeters?: number;
  status: LocationVerificationStatus;
  reason?: string;
}

export interface IManualCorrectionRecord {
  correctedAt: Date;
  correctedBy: Types.ObjectId;
  previousValues: Record<string, unknown>;
  reason: string;
}

export interface IManualOverrideRecord {
  overriddenAt: Date;
  overriddenBy: Types.ObjectId;
  reason: string;
  overrideType: string;
}

export interface IAttendanceVoidDetails {
  voidedAt: Date;
  voidedBy: Types.ObjectId;
  reason: string;
}

export interface IAttendance extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId: Types.ObjectId;
  customerId: Types.ObjectId;
  membershipId?: Types.ObjectId;
  deviceId?: Types.ObjectId;
  qrId?: Types.ObjectId;
  attendanceDate: string; // YYYY-MM-DD
  checkedInAt: Date;
  checkedOutAt?: Date;
  durationSeconds?: number;
  status: AttendanceStatus;
  checkInMethod: AttendanceMethod;
  checkOutMethod?: AttendanceMethod;
  locationVerification?: ILocationVerification;
  checkInLocation?: ILocationCoords;
  checkOutLocation?: ILocationCoords;
  manualCorrection?: IManualCorrectionRecord;
  correctionHistory?: IManualCorrectionRecord[];
  manualOverride?: IManualOverrideRecord;
  voidDetails?: IAttendanceVoidDetails;
  idempotencyKey?: string;
  checkOutIdempotencyKey?: string;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const locationCoordsSchema = new Schema<ILocationCoords>(
  {
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    accuracy: { type: Number }
  },
  { _id: false }
);

const locationVerificationSchema = new Schema<ILocationVerification>(
  {
    verified: { type: Boolean, required: true },
    distanceMeters: { type: Number },
    accuracyMeters: { type: Number },
    status: {
      type: String,
      enum: Object.values(LocationVerificationStatus),
      default: LocationVerificationStatus.VERIFIED
    },
    reason: { type: String, trim: true }
  },
  { _id: false }
);

const manualCorrectionSchema = new Schema<IManualCorrectionRecord>(
  {
    correctedAt: { type: Date, required: true },
    correctedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    previousValues: { type: Schema.Types.Mixed, required: true },
    reason: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const manualOverrideSchema = new Schema<IManualOverrideRecord>(
  {
    overriddenAt: { type: Date, required: true },
    overriddenBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true },
    overrideType: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const voidDetailsSchema = new Schema<IAttendanceVoidDetails>(
  {
    voidedAt: { type: Date, required: true },
    voidedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true }
  },
  { _id: false }
);

const attendanceSchema = new Schema<IAttendance>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      required: true,
      index: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    membershipId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerMembership'
    },
    deviceId: {
      type: Schema.Types.ObjectId,
      ref: 'CustomerDevice',
      index: true
    },
    qrId: {
      type: Schema.Types.ObjectId,
      ref: 'AttendanceQr'
    },
    attendanceDate: {
      type: String,
      required: true,
      index: true
    },
    checkedInAt: {
      type: Date,
      required: true,
      index: true
    },
    checkedOutAt: {
      type: Date
    },
    durationSeconds: {
      type: Number,
      min: 0
    },
    status: {
      type: String,
      enum: Object.values(AttendanceStatus),
      default: AttendanceStatus.OPEN,
      index: true
    },
    checkInMethod: {
      type: String,
      enum: Object.values(AttendanceMethod),
      default: AttendanceMethod.QR
    },
    checkOutMethod: {
      type: String,
      enum: Object.values(AttendanceMethod)
    },
    locationVerification: {
      type: locationVerificationSchema
    },
    checkInLocation: {
      type: locationCoordsSchema
    },
    checkOutLocation: {
      type: locationCoordsSchema
    },
    manualCorrection: {
      type: manualCorrectionSchema
    },
    correctionHistory: {
      type: [manualCorrectionSchema],
      default: []
    },
    manualOverride: {
      type: manualOverrideSchema
    },
    voidDetails: {
      type: voidDetailsSchema
    },
    idempotencyKey: {
      type: String,
      trim: true
    },
    checkOutIdempotencyKey: {
      type: String,
      trim: true
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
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

// Indexes
attendanceSchema.index({ tenantId: 1, branchId: 1, customerId: 1, checkedInAt: -1 });
attendanceSchema.index({ tenantId: 1, branchId: 1, attendanceDate: 1 });
attendanceSchema.index({ tenantId: 1, customerId: 1, checkedInAt: -1 });
attendanceSchema.index({ tenantId: 1, status: 1, branchId: 1 });

// Database-level constraint: A customer can have only ONE OPEN attendance session in a tenant
attendanceSchema.index(
  { tenantId: 1, customerId: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: AttendanceStatus.OPEN }
  }
);

// Idempotency key uniqueness
attendanceSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);

attendanceSchema.index(
  { tenantId: 1, checkOutIdempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { checkOutIdempotencyKey: { $type: 'string' } }
  }
);

export const AttendanceModel = model<IAttendance>('Attendance', attendanceSchema);

