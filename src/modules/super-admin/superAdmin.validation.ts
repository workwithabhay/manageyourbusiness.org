import { z } from 'zod';

export const superAdminLoginSchema = z.object({
  email: z.string().email().toLowerCase().trim()
});

export const superAdminVerifyOtpSchema = z.object({
  email: z.string().email().toLowerCase().trim(),
  otp: z.string().length(6, 'OTP must be 6 digits').regex(/^\d{6}$/)
});

export const suspendTenantSchema = z.object({
  reason: z.string().min(3, 'Reason must be at least 3 characters').max(500)
});

