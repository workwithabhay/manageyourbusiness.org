import { z } from 'zod';
import { Types } from 'mongoose';
import { CustomChargeType, CustomChargeStatus } from '../../shared/enums/customCharge.enum';

const objectIdSchema = z.string().refine((val) => Types.ObjectId.isValid(val), {
  message: 'Invalid ObjectId format'
});

export const createCustomChargeSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').max(100, 'Name cannot exceed 100 characters').trim(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').trim().optional(),
  amount: z.number().int('Amount must be an integer in minor units (e.g. paise)').min(0, 'Amount cannot be negative'),
  currency: z.string().length(3, 'Currency must be a 3-letter ISO code').default('INR'),
  type: z.nativeEnum(CustomChargeType),
  isTaxable: z.boolean().default(false),
  applicableBranchIds: z.array(objectIdSchema).default([]),
  status: z.nativeEnum(CustomChargeStatus).default(CustomChargeStatus.ACTIVE)
});

export const updateCustomChargeSchema = createCustomChargeSchema.partial();

export const customChargeQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(CustomChargeStatus).optional(),
  type: z.nativeEnum(CustomChargeType).optional(),
  search: z.string().trim().optional(),
  branchId: objectIdSchema.optional()
});

export type CreateCustomChargeInput = z.infer<typeof createCustomChargeSchema>;
export type UpdateCustomChargeInput = z.infer<typeof updateCustomChargeSchema>;
export type CustomChargeQueryInput = z.infer<typeof customChargeQuerySchema>;
