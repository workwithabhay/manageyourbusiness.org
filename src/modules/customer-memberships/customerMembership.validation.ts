import { z } from 'zod';
import { Types } from 'mongoose';
import { CustomerMembershipStatus, DiscountType } from '../../shared/enums/customerMembership.enum';

const objectIdSchema = z.string().refine((val) => Types.ObjectId.isValid(val), {
  message: 'Invalid ObjectId format'
});

export const discountSchema = z.object({
  type: z.nativeEnum(DiscountType),
  value: z.number().min(0, 'Discount value cannot be negative'),
  reason: z.string().max(200, 'Discount reason cannot exceed 200 characters').trim().optional()
});

export const createCustomerMembershipSchema = z.object({
  customerId: objectIdSchema,
  planId: objectIdSchema,
  branchId: objectIdSchema,
  startDate: z.coerce.date().optional(),
  discount: discountSchema.optional(),
  customChargeIds: z.array(objectIdSchema).default([]),
  idempotencyKey: z.string().max(100).trim().optional()
});

export const renewMembershipSchema = z.object({
  planId: objectIdSchema.optional(),
  startDate: z.coerce.date().optional(),
  discount: discountSchema.optional(),
  customChargeIds: z.array(objectIdSchema).optional(),
  idempotencyKey: z.string().max(100).trim().optional()
});

export const holdMembershipSchema = z.object({
  reason: z.string().max(300, 'Reason cannot exceed 300 characters').trim().optional()
});

export const cancelMembershipSchema = z.object({
  reason: z.string().min(2, 'Cancellation reason is required').max(300).trim()
});

export const listMembershipsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  customerId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  planId: objectIdSchema.optional(),
  status: z.nativeEnum(CustomerMembershipStatus).optional(),
  category: z.string().trim().optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  search: z.string().trim().optional()
});

export type CreateCustomerMembershipInput = z.infer<typeof createCustomerMembershipSchema>;
export type RenewMembershipInput = z.infer<typeof renewMembershipSchema>;
export type HoldMembershipInput = z.infer<typeof holdMembershipSchema>;
export type CancelMembershipInput = z.infer<typeof cancelMembershipSchema>;
export type ListMembershipsQueryInput = z.infer<typeof listMembershipsQuerySchema>;
