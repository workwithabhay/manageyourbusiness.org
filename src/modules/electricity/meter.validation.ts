import { z } from 'zod';
import { Types } from 'mongoose';
import { MeterStatus, MeterType } from './meter.model';

const objectIdSchema = z.string().refine((val) => Types.ObjectId.isValid(val), {
  message: 'Invalid ObjectId format'
});

export const createMeterSchema = z.object({
  customerId: objectIdSchema,
  branchId: objectIdSchema.optional(),
  meterIdentifier: z.string().min(2, 'Meter identifier must be at least 2 characters').max(50).trim(),
  meterType: z.nativeEnum(MeterType).default(MeterType.SUB_METER),
  unitLabel: z.string().max(100).trim().optional(),
  installationDate: z.coerce.date().optional(),
  initialReading: z.number().min(0, 'Initial reading cannot be negative').default(0),
  ratePerUnitPaise: z.number().int('Rate per unit must be an integer in paise').min(0),
  fixedChargePaise: z.number().int('Fixed charge must be an integer in paise').min(0).default(0),
  notes: z.string().max(300).trim().optional()
});

export const updateMeterSchema = z.object({
  customerId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  meterType: z.nativeEnum(MeterType).optional(),
  unitLabel: z.string().max(100).trim().optional(),
  ratePerUnitPaise: z.number().int().min(0).optional(),
  fixedChargePaise: z.number().int().min(0).optional(),
  notes: z.string().max(300).trim().optional()
});

export const updateMeterStatusSchema = z.object({
  status: z.nativeEnum(MeterStatus)
});

export const listMetersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  customerId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  status: z.nativeEnum(MeterStatus).optional(),
  search: z.string().trim().optional()
});

export type CreateMeterInput = z.infer<typeof createMeterSchema>;
export type UpdateMeterInput = z.infer<typeof updateMeterSchema>;
export type ListMetersQueryInput = z.infer<typeof listMetersQuerySchema>;

