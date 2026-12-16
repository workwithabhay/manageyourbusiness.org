import { z } from 'zod';
import {
  PaymentMethodConfigType,
  PaymentMethodQrMode,
  PaymentProofStatus,
  PaymentRequestStatus
} from '../../shared/enums/payment.enum';

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const createPaymentMethodSchema = z.object({
  branchId: z.string().regex(objectIdRegex, 'Invalid branch ID format').optional().nullable(),
  methodType: z.nativeEnum(PaymentMethodConfigType).default(PaymentMethodConfigType.MANUAL_UPI),
  upiId: z.string().min(3, 'UPI ID is required').max(320),
  displayName: z.string().min(2, 'Display name must be at least 2 characters').max(120),
  businessName: z.string().min(2, 'Business name must be at least 2 characters').max(150).optional(),
  qrMode: z.nativeEnum(PaymentMethodQrMode).default(PaymentMethodQrMode.DYNAMIC),
  instructions: z.string().max(600).optional(),
  isActive: z.boolean().default(true),
  replaceExistingActive: z.boolean().default(false)
});

export const updatePaymentMethodSchema = z.object({
  branchId: z.string().regex(objectIdRegex, 'Invalid branch ID format').optional().nullable(),
  upiId: z.string().min(3).max(320).optional(),
  displayName: z.string().min(2).max(120).optional(),
  businessName: z.string().min(2).max(150).optional(),
  qrMode: z.nativeEnum(PaymentMethodQrMode).optional(),
  instructions: z.string().max(600).optional().nullable(),
  isActive: z.boolean().optional(),
  replaceExistingActive: z.boolean().optional()
});

export const listPaymentMethodsQuerySchema = z.object({
  branchId: z.string().regex(objectIdRegex).optional(),
  includeInactive: z
    .preprocess((val) => val === 'true' || val === true, z.boolean())
    .optional()
});

export const createPaymentRequestSchema = z.object({
  invoiceId: z.string().regex(objectIdRegex, 'Valid invoice ID is required'),
  branchId: z.string().regex(objectIdRegex, 'Invalid branch ID format').optional(),
  sendEmail: z.boolean().default(true),
  rotateIfActive: z.boolean().default(true),
  expiresInHours: z.coerce.number().int().min(1).max(24 * 90).optional(),
  idempotencyKey: z.string().trim().max(120).optional()
});

export const listPaymentRequestsQuerySchema = z.object({
  customerId: z.string().regex(objectIdRegex).optional(),
  invoiceId: z.string().regex(objectIdRegex).optional(),
  branchId: z.string().regex(objectIdRegex).optional(),
  status: z.nativeEnum(PaymentRequestStatus).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export const resendPaymentRequestSchema = z.object({
  sendEmail: z.boolean().default(true),
  rotateToken: z.boolean().default(true)
});

export const listPaymentProofsQuerySchema = z.object({
  status: z.nativeEnum(PaymentProofStatus).optional(),
  customerId: z.string().regex(objectIdRegex).optional(),
  invoiceId: z.string().regex(objectIdRegex).optional(),
  branchId: z.string().regex(objectIdRegex).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

export const approvePaymentProofSchema = z.object({
  verifiedAmountPaise: z.number().int().positive('Verified amount must be a positive integer in paise'),
  utrReference: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(400).optional(),
  idempotencyKey: z.string().trim().max(120).optional()
});

export const rejectPaymentProofSchema = z.object({
  reason: z.string().trim().min(3, 'Rejection reason must be at least 3 characters').max(500),
  notes: z.string().trim().max(400).optional()
});

export const underReviewPaymentProofSchema = z.object({
  notes: z.string().trim().max(400).optional()
});

export const submitPublicProofBodySchema = z.object({
  submittedAmountPaise: z.coerce.number().int().positive().optional(),
  utrReference: z.string().trim().max(100).optional(),
  customerNote: z.string().trim().max(400).optional(),
  idempotencyKey: z.string().trim().max(120).optional()
});

