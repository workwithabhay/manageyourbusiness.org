import { z } from 'zod';
import { BusinessCategory, TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';

export const superAdminLoginSchema = z.object({
  email: z.string().email('Valid email address is required').toLowerCase().trim()
});

export const superAdminVerifyOtpSchema = z.object({
  email: z.string().email('Valid email address is required').toLowerCase().trim(),
  otp: z.string().length(6, 'OTP must be 6 digits').regex(/^\d{6}$/, 'OTP must be numeric')
});

export const suspendTenantSchema = z.object({
  reason: z.string().min(3, 'Reason must be at least 3 characters long').max(500, 'Reason cannot exceed 500 characters').trim(),
  confirmation: z.boolean().optional().default(true)
});

export const reactivateTenantSchema = z
  .object({
    reason: z.string().max(500).trim().optional()
  })
  .optional()
  .default({});

export const adjustSubscriptionSchema = z.object({
  planTier: z.string().trim().optional(),
  extendDays: z.number().int().min(1).max(365).optional(),
  status: z.nativeEnum(SubscriptionStatus).optional(),
  reason: z.string().min(3, 'Reason for manual adjustment must be at least 3 characters long').max(500).trim()
});

export const listBusinessesQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().trim().optional(),
  status: z.nativeEnum(TenantStatus).optional(),
  category: z.nativeEnum(BusinessCategory).optional(),
  planTier: z.string().trim().optional(),
  sortBy: z.enum(['createdAt', 'name']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc')
});

export const platformAnalyticsQuerySchema = z
  .object({
    startDate: z.string().trim().optional(),
    endDate: z.string().trim().optional(),
    category: z.nativeEnum(BusinessCategory).optional(),
    planTier: z.string().trim().optional()
  })
  .refine(
    (data) => {
      if (data.startDate && isNaN(Date.parse(data.startDate))) return false;
      if (data.endDate && isNaN(Date.parse(data.endDate))) return false;
      if (data.startDate && data.endDate) {
        return new Date(data.startDate) <= new Date(data.endDate);
      }
      return true;
    },
    {
      message: 'Valid date range is required with startDate before or equal to endDate',
      path: ['startDate']
    }
  );

export const listAuditLogsQuerySchema = z
  .object({
    page: z.coerce.number().int().positive().default(1),
    limit: z.coerce.number().int().positive().max(100).default(20),
    action: z.string().trim().optional(),
    actorType: z.enum(['USER', 'SUPER_ADMIN', 'SYSTEM', 'ANONYMOUS']).optional(),
    resourceType: z.string().trim().optional(),
    tenantId: z.string().trim().optional(),
    startDate: z.string().trim().optional(),
    endDate: z.string().trim().optional()
  })
  .refine(
    (data) => {
      if (data.startDate && isNaN(Date.parse(data.startDate))) return false;
      if (data.endDate && isNaN(Date.parse(data.endDate))) return false;
      if (data.startDate && data.endDate) {
        return new Date(data.startDate) <= new Date(data.endDate);
      }
      return true;
    },
    {
      message: 'Valid date range is required with startDate before or equal to endDate',
      path: ['startDate']
    }
  );

export const revokeSessionSchema = z.object({
  sessionId: z.string().min(1, 'Session ID is required').trim(),
  reason: z.string().min(3, 'Revocation reason must be at least 3 characters long').max(200).trim().default('Administrative revocation')
});

export const listSubscriptionsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().trim().optional(),
  status: z.nativeEnum(SubscriptionStatus).optional(),
  planId: z.string().trim().optional()
});

export const listPaymentsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  status: z.string().trim().optional(),
  method: z.string().trim().optional(),
  startDate: z.string().trim().optional(),
  endDate: z.string().trim().optional()
});
