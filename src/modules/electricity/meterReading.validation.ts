import { z } from 'zod';
import { MeterReadingStatus } from '../../shared/enums/payment.enum';

export const recordMeterReadingSchema = z
  .object({
    meterId: z.string().optional(),
    customerId: z.string().optional(),
    branchId: z.string().optional(),
    meterIdentifier: z.string().trim().optional(),
    previousReading: z.number().min(0, 'Previous reading cannot be negative').optional(),
    currentReading: z.number().min(0, 'Current reading cannot be negative'),
    ratePerUnitPaise: z.number().int().min(0, 'Rate per unit in paise cannot be negative').optional(),
    currency: z.string().default('INR'),
    readingDate: z.string().datetime().optional(),
    photoUrl: z.string().url().optional(),
    notes: z.string().trim().optional()
  })
  .refine(
    (val) =>
      Boolean(val.meterId) ||
      (Boolean(val.customerId) &&
        Boolean(val.meterIdentifier) &&
        val.previousReading !== undefined &&
        val.ratePerUnitPaise !== undefined),
    {
      message:
        'Either meterId or (customerId, meterIdentifier, previousReading, ratePerUnitPaise) must be provided.'
    }
  );

export const correctMeterReadingSchema = z.object({
  previousReading: z.number().min(0).optional(),
  currentReading: z.number().min(0, 'Current reading cannot be negative'),
  reason: z.string().min(3, 'Correction reason must be at least 3 characters').max(300).trim()
});

export const listMeterReadingsQuerySchema = z.object({
  meterId: z.string().optional(),
  customerId: z.string().optional(),
  branchId: z.string().optional(),
  meterIdentifier: z.string().optional(),
  status: z.nativeEnum(MeterReadingStatus).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  page: z.coerce.number().optional(),
  limit: z.coerce.number().optional()
});

