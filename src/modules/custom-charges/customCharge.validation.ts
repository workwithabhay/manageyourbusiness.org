import { z } from 'zod';
import { Types } from 'mongoose';
import { CustomChargeType, CustomChargeStatus } from '../../shared/enums/customCharge.enum';
import { DiscountType } from '../../shared/enums/customerMembership.enum';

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

export const assignCustomChargeSchema = z
  .object({
    customerId: objectIdSchema,
    chargeId: objectIdSchema.optional(),
    customName: z.string().min(2).max(100).trim().optional(),
    amount: z.number().int('Amount must be an integer in paise').min(0).optional(),
    quantity: z.number().int().min(1).max(100).default(1),
    branchId: objectIdSchema.optional(),
    dueDate: z.coerce.date().optional(),
    discount: z
      .object({
        type: z.nativeEnum(DiscountType),
        value: z.number().min(0),
        reason: z.string().max(200).trim().optional()
      })
      .optional(),
    notes: z.string().max(300).trim().optional(),
    idempotencyKey: z.string().max(100).trim().optional()
  })
  .refine((val) => Boolean(val.chargeId) || (Boolean(val.customName) && val.amount !== undefined), {
    message: 'Either chargeId or both customName and amount are required.'
  });

export type CreateCustomChargeInput = z.infer<typeof createCustomChargeSchema>;
export type UpdateCustomChargeInput = z.infer<typeof updateCustomChargeSchema>;
export type CustomChargeQueryInput = z.infer<typeof customChargeQuerySchema>;
export type AssignCustomChargeInput = z.infer<typeof assignCustomChargeSchema>;
