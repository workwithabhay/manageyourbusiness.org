import { Schema, model, Document, Types } from 'mongoose';
import { NotificationCategory } from './notification.enums';

export type PreferenceScope = 'TENANT_DEFAULT' | 'USER' | 'CUSTOMER';

export interface ICategoryChannelSetting {
  inApp: boolean;
  email: boolean;
}

export interface IQuietHours {
  enabled: boolean;
  startHour: number; // 0-23
  endHour: number; // 0-23
  timezone: string;
}

export interface INotificationPreference extends Document {
  _id: Types.ObjectId;
  tenantId: Types.ObjectId;
  scope: PreferenceScope;
  userId?: Types.ObjectId | null;
  customerId?: Types.ObjectId | null;
  channels: {
    inApp: boolean;
    email: boolean;
    whatsapp: boolean;
  };
  routineAttendanceAlertsEnabled: boolean;
  categoryPreferences: Record<NotificationCategory, ICategoryChannelSetting>;
  branchIds: Types.ObjectId[];
  quietHours: IQuietHours;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export const buildDefaultCategoryPreferences = (): Record<
  NotificationCategory,
  ICategoryChannelSetting
> => ({
  [NotificationCategory.MEMBERSHIP]: { inApp: true, email: true },
  [NotificationCategory.PAYMENT]: { inApp: true, email: true },
  [NotificationCategory.INVOICE]: { inApp: true, email: true },
  [NotificationCategory.ATTENDANCE]: { inApp: true, email: false },
  [NotificationCategory.CUSTOMER]: { inApp: true, email: true },
  [NotificationCategory.ELECTRICITY]: { inApp: true, email: true },
  [NotificationCategory.REVIEW]: { inApp: true, email: true },
  [NotificationCategory.SUBSCRIPTION]: { inApp: true, email: true },
  [NotificationCategory.SYSTEM]: { inApp: true, email: false },
  [NotificationCategory.SECURITY]: { inApp: true, email: true }
});

const notificationPreferenceSchema = new Schema<INotificationPreference>(
  {
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: true,
      index: true
    },
    scope: {
      type: String,
      enum: ['TENANT_DEFAULT', 'USER', 'CUSTOMER'],
      required: true
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    customerId: {
      type: Schema.Types.ObjectId,
      ref: 'Customer',
      default: null
    },
    channels: {
      inApp: { type: Boolean, default: true },
      email: { type: Boolean, default: true },
      whatsapp: { type: Boolean, default: false }
    },
    routineAttendanceAlertsEnabled: {
      type: Boolean,
      default: true
    },
    categoryPreferences: {
      type: Schema.Types.Mixed,
      default: buildDefaultCategoryPreferences
    },
    branchIds: [
      {
        type: Schema.Types.ObjectId,
        ref: 'Branch'
      }
    ],
    quietHours: {
      enabled: { type: Boolean, default: false },
      startHour: { type: Number, min: 0, max: 23, default: 22 },
      endHour: { type: Number, min: 0, max: 23, default: 7 },
      timezone: { type: String, default: 'Asia/Kolkata', trim: true }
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

notificationPreferenceSchema.index(
  { tenantId: 1, scope: 1, userId: 1, customerId: 1 },
  { unique: true }
);

export const NotificationPreferenceModel = model<INotificationPreference>(
  'NotificationPreference',
  notificationPreferenceSchema
);

