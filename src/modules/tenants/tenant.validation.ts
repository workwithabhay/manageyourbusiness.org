import { z } from 'zod';
import { BusinessCategory } from '../../shared/enums/tenantStatus.enum';

export const updateBusinessProfileSchema = z.object({
  name: z.string().min(2).max(150).optional(),
  category: z.nativeEnum(BusinessCategory).optional(),
  address: z
    .object({
      street: z.string().max(200).optional(),
      city: z.string().min(2).max(100).optional(),
      state: z.string().min(2).max(100).optional(),
      pinCode: z.string().min(4).max(20).optional(),
      country: z.string().optional(),
      timezone: z.string().optional()
    })
    .optional(),
  logoUrl: z.string().url().optional().or(z.literal('')),
  description: z.string().max(1000).optional()
});

export type UpdateBusinessProfileInput = z.infer<typeof updateBusinessProfileSchema>;

