import { Schema, model, Document, Types } from 'mongoose';
import { AttendanceQrStatus } from '../../shared/enums/attendance.enum';

export interface IAttendanceQr extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  branchId: Types.ObjectId;
  name: string;
  code: string;
  tokenHash: string;
  status: AttendanceQrStatus;
  mode: 'PRINTED' | 'DYNAMIC';
  expiresAt?: Date;
  rotatedAt?: Date;
  lastRotatedBy?: Types.ObjectId;
  deactivatedAt?: Date;
  deactivatedBy?: Types.ObjectId;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const attendanceQrSchema = new Schema<IAttendanceQr>(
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
    name: {
      type: String,
      required: true,
      trim: true,
      default: 'Main Entrance'
    },
    code: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    status: {
      type: String,
      enum: Object.values(AttendanceQrStatus),
      default: AttendanceQrStatus.ACTIVE,
      index: true
    },
    mode: {
      type: String,
      enum: ['PRINTED', 'DYNAMIC'],
      default: 'PRINTED'
    },
    expiresAt: {
      type: Date
    },
    rotatedAt: {
      type: Date
    },
    lastRotatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
    },
    deactivatedAt: {
      type: Date
    },
    deactivatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User'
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
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.tokenHash; // NEVER expose tokenHash in JSON responses
        return ret;
      }
    }
  }
);

// Indexes
attendanceQrSchema.index({ tenantId: 1, branchId: 1, createdAt: -1 });

// Ensure only one ACTIVE QR code per branch at any time
attendanceQrSchema.index(
  { tenantId: 1, branchId: 1, status: 1 },
  {
    unique: true,
    partialFilterExpression: { status: AttendanceQrStatus.ACTIVE }
  }
);

export const AttendanceQrModel = model<IAttendanceQr>('AttendanceQr', attendanceQrSchema);

