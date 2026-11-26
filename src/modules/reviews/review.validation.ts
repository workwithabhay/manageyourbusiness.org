import { z } from 'zod';
import { FeedbackStatus } from '../../shared/enums/review.enum';

const hexColorRegex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const httpsUrlSchema = z
  .string()
  .trim()
  .url('Must be a valid URL')
  .refine((url) => url.startsWith('https://'), {
    message: 'Google Review URL must use the HTTPS protocol'
  });

export const reviewQrThemeSchema = z.object({
  primaryColor: z.string().trim().regex(hexColorRegex, 'Invalid hex color code').optional(),
  backgroundColor: z.string().trim().regex(hexColorRegex, 'Invalid hex color code').optional(),
  logoUrl: z.string().trim().url('Invalid logo URL').refine((url) => url.startsWith('https://'), {
    message: 'Logo URL must use HTTPS protocol'
  }).optional()
});

export const createReviewQrSchema = z.object({
  branchId: z.string().trim().min(1, 'Branch ID is required').optional(),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100).optional(),
  greeting: z.string().trim().max(200, 'Greeting cannot exceed 200 characters').optional(),
  description: z.string().trim().max(500, 'Description cannot exceed 500 characters').optional(),
  theme: reviewQrThemeSchema.optional(),
  googleReviewUrl: httpsUrlSchema.optional(),
  publicReviewEnabled: z.boolean().optional(),
  expiresAt: z.string().datetime().optional()
});

export const updateReviewQrSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  branchId: z.string().trim().min(1).optional().nullable(),
  greeting: z.string().trim().max(200).optional(),
  description: z.string().trim().max(500).optional(),
  theme: reviewQrThemeSchema.optional(),
  googleReviewUrl: httpsUrlSchema.optional().nullable(),
  publicReviewEnabled: z.boolean().optional(),
  expiresAt: z.string().datetime().optional().nullable()
});

export const rotateReviewQrSchema = z.object({
  expiresAt: z.string().datetime().optional()
});

export const deactivateReviewQrSchema = z.object({
  reason: z.string().trim().max(500).optional()
});

export const publicReviewSubmitSchema = z.object({
  rating: z
    .number()
    .int('Rating must be an integer')
    .min(1, 'Rating must be at least 1')
    .max(5, 'Rating cannot exceed 5'),
  feedbackText: z.string().trim().max(2000, 'Feedback text cannot exceed 2000 characters').optional(),
  tags: z.array(z.string().trim().max(50)).max(10).optional(),
  customerName: z.string().trim().max(100).optional(),
  customerEmail: z.string().trim().email('Invalid email address').max(150).optional(),
  customerPhone: z.string().trim().max(20).optional(),
  idempotencyKey: z.string().trim().max(128).optional()
});

export const updateFeedbackStatusSchema = z.object({
  status: z.nativeEnum(FeedbackStatus),
  resolutionNotes: z.string().trim().max(2000, 'Resolution notes cannot exceed 2000 characters').optional()
});

export const createInternalNoteSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1, 'Note cannot be empty')
    .max(2000, 'Note cannot exceed 2000 characters')
});

export const listFeedbackQuerySchema = z
  .object({
    rating: z.coerce.number().int().min(1).max(5).optional(),
    status: z.nativeEnum(FeedbackStatus).optional(),
    branchId: z.string().trim().optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
    search: z.string().trim().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return new Date(data.startDate) <= new Date(data.endDate);
      }
      return true;
    },
    { message: 'startDate must be less than or equal to endDate' }
  );

export const reviewAnalyticsQuerySchema = z
  .object({
    branchId: z.string().trim().optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional()
  })
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return new Date(data.startDate) <= new Date(data.endDate);
      }
      return true;
    },
    { message: 'startDate must be less than or equal to endDate' }
  );
