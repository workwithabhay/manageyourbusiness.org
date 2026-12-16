import { z } from 'zod';
import { NotificationCategory, NotificationPriority } from './notification.enums';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier format');

export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  category: z.nativeEnum(NotificationCategory).optional(),
  priority: z.nativeEnum(NotificationPriority).optional(),
  isRead: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  branchId: objectIdString.optional(),
  search: z.string().trim().max(120).optional()
});

export const notificationIdParamsSchema = z.object({
  id: objectIdString
});

export const markAllReadBodySchema = z
  .object({
    category: z.nativeEnum(NotificationCategory).optional(),
    branchId: objectIdString.optional()
  })
  .optional()
  .default({});

const categoryChannelPatchSchema = z
  .object({
    inApp: z.boolean().optional(),
    email: z.boolean().optional()
  })
  .strict();

export const updateNotificationPreferencesSchema = z
  .object({
    scope: z.enum(['USER', 'TENANT_DEFAULT']).optional().default('USER'),
    channels: z
      .object({
        inApp: z.boolean().optional(),
        email: z.boolean().optional(),
        whatsapp: z.boolean().optional()
      })
      .strict()
      .optional(),
    routineAttendanceAlertsEnabled: z.boolean().optional(),
    categoryPreferences: z
      .record(z.string(), categoryChannelPatchSchema)
      .refine(
        (obj) =>
          Object.keys(obj).every((k) =>
            Object.values(NotificationCategory).includes(k as NotificationCategory)
          ),
        { message: 'Invalid notification category in categoryPreferences' }
      )
      .optional(),
    branchIds: z.array(objectIdString).max(50).optional(),
    quietHours: z
      .object({
        enabled: z.boolean().optional(),
        startHour: z.number().int().min(0).max(23).optional(),
        endHour: z.number().int().min(0).max(23).optional(),
        timezone: z.string().trim().min(2).max(80).optional()
      })
      .strict()
      .optional()
  })
  .strict();

export const listDeliveriesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['PENDING', 'RETRYING', 'SENT', 'FAILED', 'SKIPPED']).optional(),
  category: z.nativeEnum(NotificationCategory).optional()
});
