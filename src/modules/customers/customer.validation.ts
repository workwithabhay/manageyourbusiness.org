import { z } from 'zod';
import { CustomerStatus, Gender, RegistrationSource } from '../../shared/enums/customerStatus.enum';

export const customerAddressSchema = z.object({
  street: z.string().max(200).optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  postalCode: z.string().max(20).optional(),
  country: z.string().max(100).optional()
});

export const customerEmergencyContactSchema = z.object({
  name: z.string().max(100).optional(),
  phone: z.string().max(20).optional(),
  relation: z.string().max(50).optional()
});

export const createCustomerSchema = z.object({
  branchId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid branch ID format').optional(),
  firstName: z.string().min(1, 'First name is required').max(100),
  lastName: z.string().max(100).optional(),
  email: z.string().email('Invalid email address format').optional().or(z.literal('')),
  phone: z.string().min(7, 'Phone number must be at least 7 digits').max(20),
  countryCallingCode: z.string().max(5).default('+91'),
  gender: z.nativeEnum(Gender).optional(),
  dateOfBirth: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional(),
  address: customerAddressSchema.optional(),
  emergencyContact: customerEmergencyContactSchema.optional(),
  customFields: z.record(z.string(), z.unknown()).optional()
});

export const updateCustomerSchema = z.object({
  branchId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid branch ID format').optional().nullable(),
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().max(100).optional(),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  phone: z.string().min(7).max(20).optional(),
  countryCallingCode: z.string().max(5).optional(),
  gender: z.nativeEnum(Gender).optional().nullable(),
  dateOfBirth: z
    .string()
    .datetime({ offset: true })
    .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
    .optional()
    .nullable(),
  address: customerAddressSchema.optional(),
  emergencyContact: customerEmergencyContactSchema.optional(),
  customFields: z.record(z.string(), z.unknown()).optional()
});

export const updateCustomerStatusSchema = z.object({
  status: z.enum([CustomerStatus.ACTIVE, CustomerStatus.INACTIVE])
});

export const listCustomersQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().max(100).optional(),
  status: z.nativeEnum(CustomerStatus).optional(),
  branchId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
  source: z.nativeEnum(RegistrationSource).optional(),
  sortBy: z.enum(['createdAt', 'fullName', 'customerCode', 'status']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc')
});

export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
