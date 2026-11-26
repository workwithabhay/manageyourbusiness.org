import { z } from 'zod';
import { PaymentMethod, PaymentStatus, PaymentGatewayProviderName } from '../../shared/enums/payment.enum';

export const recordManualPaymentSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  branchId: z.string().optional(),
  totalAmount: z.number().int().positive('Total amount must be a positive integer in minor units (paise)'),
  currency: z.string().default('INR'),
  method: z.nativeEnum(PaymentMethod),
  paymentDate: z.string().datetime().optional(),
  reference: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  idempotencyKey: z.string().trim().optional(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1, 'Invoice ID is required'),
        amount: z.number().int().positive('Allocation amount must be a positive integer in paise')
      })
    )
    .optional()
});

export const createGatewayOrderSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  branchId: z.string().optional(),
  totalAmount: z.number().int().positive('Total amount must be a positive integer in minor units (paise)'),
  currency: z.string().default('INR'),
  provider: z.nativeEnum(PaymentGatewayProviderName).optional(),
  idempotencyKey: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  allocations: z
    .array(
      z.object({
        invoiceId: z.string().min(1, 'Invoice ID is required'),
        amount: z.number().int().positive('Allocation amount must be a positive integer in paise')
      })
    )
    .optional()
});

export const verifyGatewayPaymentSchema = z.object({
  orderId: z.string().min(1, 'Order ID is required'),
  paymentId: z.string().min(1, 'Payment ID is required'),
  signature: z.string().min(1, 'Signature is required')
});

export const processRefundSchema = z.object({
  amount: z.number().int().positive('Refund amount must be a positive integer in minor units (paise)'),
  reason: z.string().min(3, 'Reason must be at least 3 characters long'),
  idempotencyKey: z.string().trim().optional()
});

export const listPaymentsQuerySchema = z.object({
  customerId: z.string().optional(),
  branchId: z.string().optional(),
  status: z.nativeEnum(PaymentStatus).optional(),
  method: z.nativeEnum(PaymentMethod).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional()
});

export const cancelReceiptSchema = z.object({
  reason: z.string().min(3, 'Cancellation reason must be at least 3 characters')
});

export const paymentAnalyticsQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional()
});

