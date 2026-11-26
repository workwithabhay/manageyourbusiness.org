import { z } from 'zod';
import { MeterReadingStatus } from '../../shared/enums/payment.enum';

export const recordMeterReadingSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  branchId: z.string().optional(),
  meterIdentifier: z.string().min(1, 'Meter identifier is required').trim(),
  previousReading: z.number().min(0, 'Previous reading cannot be negative'),
  currentReading: z.number().min(0, 'Current reading cannot be negative'),
  ratePerUnitPaise: z.number().int().min(0, 'Rate per unit in paise cannot be negative'),
  currency: z.string().default('INR'),
  readingDate: z.string().datetime().optional(),
  photoUrl: z.string().url().optional(),
  notes: z.string().trim().optional()
});

export const listMeterReadingsQuerySchema = z.object({
  customerId: z.string().optional(),
  branchId: z.string().optional(),
  meterIdentifier: z.string().optional(),
  status: z.nativeEnum(MeterReadingStatus).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional()
});

