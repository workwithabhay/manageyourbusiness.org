import { Schema, model, Document, Types } from 'mongoose';

export interface IRegistrationSubmission extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  formId: Types.ObjectId;
  formVersion: number;
  customerId: Types.ObjectId;
  idempotencyKey?: string;
  submissionSource: string;
  ipAddress?: string;
  userAgent?: string;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const registrationSubmissionSchema = new Schema<IRegistrationSubmission>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    formId: {
      type: Schema.Types.ObjectId,
      ref: 'RegistrationForm',
      required: true,
      index: true
    },
    formVersion: {
      type: Number,
      required: true
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      required: true,
      index: true
    },
    idempotencyKey: {
      type: String,
      trim: true
    },
    submissionSource: {
      type: String,
      default: 'PUBLIC_QR',
      trim: true
    },
    ipAddress: {
      type: String,
      trim: true
    },
    userAgent: {
      type: String,
      trim: true
    },
    submittedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

// Idempotency constraint per tenant
registrationSubmissionSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true }
);

export const RegistrationSubmissionModel = model<IRegistrationSubmission>(
  'RegistrationSubmission',
  registrationSubmissionSchema
);

