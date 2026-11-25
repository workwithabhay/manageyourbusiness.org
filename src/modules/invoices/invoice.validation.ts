import { z } from 'zod';
import { Types } from 'mongoose';
import { InvoiceStatus } from '../../shared/enums/invoice.enum';

const objectIdSchema = z.string().refine((val) => Types.ObjectId.isValid(val), {
  message: 'Invalid ObjectId format'
});

export const listInvoicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  customerId: objectIdSchema.optional(),
  membershipId: objectIdSchema.optional(),
  status: z.nativeEnum(InvoiceStatus).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  search: z.string().trim().optional()
});

export const voidInvoiceSchema = z.object({
  reason: z.string().min(3, 'Reason must be at least 3 characters').max(500, 'Reason cannot exceed 500 characters').trim()
});

export type ListInvoicesQueryInput = z.infer<typeof listInvoicesQuerySchema>;
export type VoidInvoiceInput = z.infer<typeof voidInvoiceSchema>;

