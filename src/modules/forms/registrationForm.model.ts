import { Schema, model, Document, Types } from 'mongoose';
import { FormStatus, FormTemplateType } from '../../shared/enums/form.enum';
import { IFormFieldDefinition } from './formField.types';

export interface IRegistrationForm extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  name: string;
  templateType: FormTemplateType;
  description?: string;
  status: FormStatus;
  currentPublishedVersion: number;
  publicToken?: string;
  fields: IFormFieldDefinition[];
  submitMessage: string;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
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

const registrationFormSchema = new Schema<IRegistrationForm>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true
    },
    templateType: {
      type: String,
      enum: Object.values(FormTemplateType),
      required: true,
      default: FormTemplateType.CUSTOM
    },
    description: {
      type: String,
      trim: true
    },
    status: {
      type: String,
      enum: Object.values(FormStatus),
      default: FormStatus.DRAFT,
      index: true
    },
    currentPublishedVersion: {
      type: Number,
      default: 0
    },
    publicToken: {
      type: String,
      trim: true
    },
    fields: {
      type: [formFieldSchema],
      default: []
    },
    submitMessage: {
      type: String,
      default: 'Registration submitted successfully. Welcome to our facility!'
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

// Indexes
registrationFormSchema.index({ tenantId: 1, status: 1 });
registrationFormSchema.index({ publicToken: 1 }, { unique: true, sparse: true });
registrationFormSchema.index({ tenantId: 1, name: 1 });

export const RegistrationFormModel = model<IRegistrationForm>(
  'RegistrationForm',
  registrationFormSchema
);

