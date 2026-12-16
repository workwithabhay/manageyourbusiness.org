import { Schema, model, Document, Types } from 'mongoose';
import {
  NotificationCategory,
  NotificationPriority,
  NotificationRecipientType
} from './notification.enums';

export interface INotification extends Document {
  _id: Types.ObjectId;
  tenantId?: Types.ObjectId | null;
  branchId?: Types.ObjectId | null;
  recipientType: NotificationRecipientType;
  recipientUserId?: Types.ObjectId | null;
  recipientCustomerId?: Types.ObjectId | null;
  recipientPlatformRole?: 'SUPER_ADMIN' | null;
  recipientKey: string;
  category: NotificationCategory;
  eventType: string;
  priority: NotificationPriority;
  title: string;
  message: string;
  actionUrl?: string;
  entityType?: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
  isRead: boolean;
  readAt?: Date;
  isDismissed: boolean;
  dismissedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DEFAULT_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

const notificationSchema = new Schema<INotification>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      default: null,
      index: true
    },
    branchId: {
      type: Schema.Types.ObjectId,
      ref: 'Branch',
      default: null,
      index: true
    },
    recipientType: {
      type: String,
      enum: Object.values(NotificationRecipientType),
      required: true,
      index: true
    },
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    recipientCustomerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      default: null,
      index: true
    },
    recipientPlatformRole: {
      type: String,
      enum: ['SUPER_ADMIN'],
      default: null
    },
    recipientKey: {
      type: String,
      required: true,
      trim: true
    },
    category: {
      type: String,
      enum: Object.values(NotificationCategory),
      required: true,
      index: true
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      index: true
    },
    priority: {
      type: String,
      enum: Object.values(NotificationPriority),
      default: NotificationPriority.MEDIUM
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000
    },
    actionUrl: {
      type: String,
      trim: true,
      maxlength: 300
    },
    entityType: {
      type: String,
      trim: true,
      maxlength: 80
    },
    entityId: {
      type: String,
      trim: true,
      maxlength: 120
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {}
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 200
    },
    isRead: {
      type: Boolean,
      default: false,
      index: true
    },
    readAt: {
      type: Date
    },
    isDismissed: {
      type: Boolean,
      default: false,
      index: true
    },
    dismissedAt: {
      type: Date
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + DEFAULT_RETENTION_MS)
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.__v;
        delete ret.recipientKey;
        return ret;
      }
    }
  }
);

// Staff user inbox & unread queries (strictly tenant-isolated)
notificationSchema.index({
  tenantId: 1,
  recipientType: 1,
  recipientUserId: 1,
  isDismissed: 1,
  isRead: 1,
  createdAt: -1
});

// Customer inbox & unread queries (strictly tenant-isolated)
notificationSchema.index({
  tenantId: 1,
  recipientType: 1,
  recipientCustomerId: 1,
  isDismissed: 1,
  isRead: 1,
  createdAt: -1
});

// Super Admin platform inbox queries
notificationSchema.index({
  recipientType: 1,
  recipientPlatformRole: 1,
  isDismissed: 1,
  isRead: 1,
  createdAt: -1
});

// Idempotency guarantee per recipient (only indexed when idempotencyKey is a non-empty string)
notificationSchema.index(
  { recipientKey: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } }
  }
);

// Retention TTL auto-purge
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const NotificationModel = model<INotification>('Notification', notificationSchema);
