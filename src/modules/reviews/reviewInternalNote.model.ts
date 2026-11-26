import { Schema, model, Document, Types } from 'mongoose';

export interface IReviewInternalNote extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  feedbackId: Types.ObjectId;
  staffId: Types.ObjectId;
  note: string;
  createdAt: Date;
  updatedAt: Date;
}

const reviewInternalNoteSchema = new Schema<IReviewInternalNote>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    feedbackId: {
      type: Schema.Types.ObjectId,
      ref: 'ReviewFeedback',
      required: true,
      index: true
    },
    staffId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    note: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 2000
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

reviewInternalNoteSchema.index({ tenantId: 1, feedbackId: 1, createdAt: -1 });

export const ReviewInternalNoteModel = model<IReviewInternalNote>(
  'ReviewInternalNote',
  reviewInternalNoteSchema
);

