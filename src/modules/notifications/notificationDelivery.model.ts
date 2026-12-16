import { Schema, model, Document, Types } from 'mongoose';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPriority,
  NotificationRecipientType
} from './notification.enums';

export interface INotificationDelivery extends Document {
  _id: Types.ObjectId;
  notificationId?: Types.ObjectId | null;
  tenantId?: Types.ObjectId | null;
  recipientType: NotificationRecipientType;
  recipientEmail?: string;
  recipientPhone?: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  eventType: string;
  priority: NotificationPriority;
  subject: string;
  textBody: string;
  htmlBody?: string;
  templateName: string;
  status: NotificationDeliveryStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: Date | null;
  lastAttemptAt?: Date;
  sentAt?: Date;
  providerName?: string;
  providerMessageId?: string;
  errorMessage?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const notificationDeliverySchema = new Schema<INotificationDelivery>(
  {
    notificationId: {
      type: Schema.Types.ObjectId,
      ref: 'Notification',
      default: null,
      index: true
    },
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true
    },
    recipientType: {
      type: String,
      enum: Object.values(NotificationRecipientType),
      required: true
    },
    recipientEmail: {
      type: String,
      trim: true,
      lowercase: true
    },
    recipientPhone: {
      type: String,
      trim: true
    },
    channel: {
      type: String,
      enum: Object.values(NotificationChannel),
      required: true,
      index: true
    },
    category: {
      type: String,
      enum: Object.values(NotificationCategory),
      required: true
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    priority: {
      type: String,
      enum: Object.values(NotificationPriority),
      default: NotificationPriority.MEDIUM
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 250
    },
    textBody: {
      type: String,
      required: true,
      maxlength: 4000
    },
    htmlBody: {
      type: String,
      maxlength: 20000
    },
    templateName: {
      type: String,
      required: true,
      default: 'notification_generic'
    },
    status: {
      type: String,
      enum: Object.values(NotificationDeliveryStatus),
      default: NotificationDeliveryStatus.PENDING,
      index: true
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1
    },
    nextRetryAt: {
      type: Date,
      default: null,
      index: true
    },
    lastAttemptAt: {
      type: Date
    },
    sentAt: {
      type: Date
    },
    providerName: {
      type: String,
      trim: true
    },
    providerMessageId: {
      type: String,
      trim: true
    },
    errorMessage: {
      type: String,
      trim: true,
      maxlength: 500
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 220
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.htmlBody;
        return ret;
      }
    }
  }
);

notificationDeliverySchema.index({ tenantId: 1, status: 1, createdAt: -1 });
notificationDeliverySchema.index({ status: 1, nextRetryAt: 1 });
notificationDeliverySchema.index(
  { channel: 1, idempotencyKey: 1, recipientEmail: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);
notificationDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const NotificationDeliveryModel = model<INotificationDelivery>(
  'NotificationDelivery',
  notificationDeliverySchema
);
