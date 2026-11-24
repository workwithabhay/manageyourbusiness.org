import { z } from 'zod';
import { BusinessCategory } from '../../shared/enums/tenantStatus.enum';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';

export const registerSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  phone: z.string().regex(/^\+?[1-9]\d{7,14}$/, 'Invalid phone number format').optional(),
  businessName: z.string().min(2, 'Business name must be at least 2 characters').max(150),
  businessCategory: z.nativeEnum(BusinessCategory, {
    message: 'Invalid business category'
  }),
  address: z.object({
    street: z.string().max(200).optional(),
    city: z.string().min(2, 'City is required').max(100),
    state: z.string().min(2, 'State is required').max(100),
    pinCode: z.string().min(4, 'PIN code is required').max(20),
    country: z.string().default('India'),
    timezone: z.string().default('Asia/Kolkata')
  }),
  description: z.string().max(1000).optional()
});

export const verifyEmailSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim(),
  otp: z.string().length(6, 'OTP must be exactly 6 digits').regex(/^\d{6}$/, 'OTP must be numeric')
});

export const resendOtpSchema = z.object({
  email: z.string().email().toLowerCase().trim(),
  purpose: z.nativeEnum(OtpPurpose, {
    message: 'Invalid OTP purpose'
  })
});

export const loginSchema = z.object({
  email: z.string().email('Invalid email address').toLowerCase().trim()
});

export const verifyLoginOtpSchema = z.object({
  email: z.string().email().toLowerCase().trim(),
  otp: z.string().length(6, 'OTP must be exactly 6 digits').regex(/^\d{6}$/, 'OTP must be numeric')
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().optional() // Can also be sent via cookie
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendOtpInput = z.infer<typeof resendOtpSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyLoginOtpInput = z.infer<typeof verifyLoginOtpSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
