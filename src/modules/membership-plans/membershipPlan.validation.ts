import { z } from 'zod';
import { Types } from 'mongoose';
import { PlanDurationUnit, PlanStatus, BillingInterval } from '../../shared/enums/membershipPlan.enum';

const objectIdSchema = z.string().refine((val) => Types.ObjectId.isValid(val), {
  message: 'Invalid ObjectId format'
});

export const createMembershipPlanSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').max(100, 'Name cannot exceed 100 characters').trim(),
  code: z
    .string()
    .min(2, 'Code must be at least 2 characters')
    .max(30, 'Code cannot exceed 30 characters')
    .regex(/^[A-Za-z0-9_-]+$/, 'Code can only contain letters, numbers, hyphens and underscores')
    .trim()
    .optional(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').trim().optional(),
  category: z.string().max(50, 'Category cannot exceed 50 characters').trim().optional(),
  duration: z.number().int('Duration must be an integer').min(1, 'Duration must be at least 1'),
  durationUnit: z.nativeEnum(PlanDurationUnit),
  price: z.number().int('Price must be an integer in minor units (e.g. paise)').min(0, 'Price cannot be negative'),
  currency: z.string().length(3, 'Currency must be a 3-letter ISO code').default('INR'),
  billingInterval: z.nativeEnum(BillingInterval).default(BillingInterval.ONCE),
  includedBenefits: z.array(z.string().min(1).max(100).trim()).default([]),
  applicableBranchIds: z.array(objectIdSchema).default([]),
  status: z.nativeEnum(PlanStatus).default(PlanStatus.ACTIVE)
});

export const updateMembershipPlanSchema = createMembershipPlanSchema.partial();

export const updatePlanStatusSchema = z.object({
  status: z.nativeEnum(PlanStatus)
});

export const membershipPlanQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(PlanStatus).optional(),
  category: z.string().trim().optional(),
  search: z.string().trim().optional(),
  branchId: objectIdSchema.optional()
});

export type CreateMembershipPlanInput = z.infer<typeof createMembershipPlanSchema>;
export type UpdateMembershipPlanInput = z.infer<typeof updateMembershipPlanSchema>;
export type MembershipPlanQueryInput = z.infer<typeof membershipPlanQuerySchema>;
