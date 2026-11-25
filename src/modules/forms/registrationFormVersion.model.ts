import { Schema, model, Document, Types } from 'mongoose';
import { IFormFieldDefinition } from './formField.types';

export interface IRegistrationFormVersion extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  formId: Types.ObjectId;
  version: number;
  title: string;
  description?: string;
  fields: IFormFieldDefinition[];
  submitMessage: string;
  publishedAt: Date;
  publishedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const formFieldSchema = new Schema<IFormFieldDefinition>(
  {
    key: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    type: { type: String, required: true },
    required: { type: Boolean, default: false },
    placeholder: { type: String, trim: true },
    helpText: { type: String, trim: true },
    options: [{ type: String, trim: true }],
    validation: {
      min: { type: Number },
      max: { type: Number },
      pattern: { type: String },
      minDate: { type: String },
      maxDate: { type: String }
    },
    order: { type: Number, default: 0 },
    isSystemField: { type: Boolean, default: false }
  },
  { _id: false }
);

const registrationFormVersionSchema = new Schema<IRegistrationFormVersion>(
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
    version: {
      type: Number,
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    description: {
      type: String,
      trim: true
    },
    fields: {
      type: [formFieldSchema],
      default: []
    },
    submitMessage: {
      type: String,
      default: 'Registration submitted successfully.'
    },
    publishedAt: {
      type: Date,
      default: Date.now
    },
    publishedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true
  }
);

// Immutable snapshot uniqueness
registrationFormVersionSchema.index(
  { tenantId: 1, formId: 1, version: 1 },
  { unique: true }
);

export const RegistrationFormVersionModel = model<IRegistrationFormVersion>(
  'RegistrationFormVersion',
  registrationFormVersionSchema
);

