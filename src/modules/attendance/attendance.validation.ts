import { z } from 'zod';
import { AttendanceStatus, AttendanceMethod } from '../../shared/enums/attendance.enum';

export const createQrSchema = z.object({
  branchId: z.string().min(1, 'Branch ID is required'),
  name: z.string().trim().min(2, 'QR location name must be at least 2 characters').max(100).optional(),
  mode: z.enum(['PRINTED', 'DYNAMIC']).optional(),
  expiresAt: z.string().datetime().optional()
});

export const rotateQrSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  mode: z.enum(['PRINTED', 'DYNAMIC']).optional(),
  expiresAt: z.string().datetime().optional()
});

export const validateQrSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required')
});

export const checkInSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required'),
  latitude: z.number().min(-90).max(90, 'Latitude must be between -90 and 90 degrees').optional(),
  longitude: z.number().min(-180).max(180, 'Longitude must be between -180 and 180 degrees').optional(),
  accuracy: z.number().min(0, 'Accuracy must be a non-negative number').optional(),
  deviceTimestamp: z.string().optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
  customerId: z.string().optional()
}).refine(
  (data) => (data.latitude === undefined) === (data.longitude === undefined),
  { message: 'Both latitude and longitude must be provided together.', path: ['latitude'] }
);

export const checkOutSchema = z.object({
  qrToken: z.string().trim().min(10, 'Valid QR token is required'),
  latitude: z.number().min(-90).max(90, 'Latitude must be between -90 and 90 degrees').optional(),
  longitude: z.number().min(-180).max(180, 'Longitude must be between -180 and 180 degrees').optional(),
  accuracy: z.number().min(0, 'Accuracy must be a non-negative number').optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
  customerId: z.string().optional()
}).refine(
  (data) => (data.latitude === undefined) === (data.longitude === undefined),
  { message: 'Both latitude and longitude must be provided together.', path: ['latitude'] }
);

export const manualAttendanceSchema = z.object({
  customerId: z.string().min(1, 'Customer ID is required'),
  branchId: z.string().min(1, 'Branch ID is required'),
  checkedInAt: z.string().datetime('Valid ISO check-in timestamp is required'),
  checkedOutAt: z.string().datetime('Valid ISO check-out timestamp is required').optional(),
  reason: z.string().trim().min(3, 'A clear reason for manual attendance entry is required').max(500),
  overrideLocation: z.boolean().optional()
});

export const manualCloseSchema = z.object({
  checkedOutAt: z.string().datetime('Valid ISO check-out timestamp is required').optional(),
  reason: z.string().trim().min(3, 'Reason for manual closure is required').max(500)
});

export const correctAttendanceSchema = z.object({
  checkedInAt: z.string().datetime('Valid ISO check-in timestamp').optional(),
  checkedOutAt: z.string().datetime('Valid ISO check-out timestamp').optional(),
  reason: z.string().trim().min(3, 'Reason for correction is required').max(500)
});

export const voidAttendanceSchema = z.object({
  reason: z.string().trim().min(3, 'Reason for voiding attendance is required').max(500)
});

export const attendanceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  customerId: z.string().optional(),
  branchId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.nativeEnum(AttendanceStatus).optional(),
  checkInMethod: z.nativeEnum(AttendanceMethod).optional()
});

export const reportsQuerySchema = z.object({
  branchId: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional()
});

export type ValidateQrInput = z.infer<typeof validateQrSchema>;
export type CreateQrInput = z.infer<typeof createQrSchema>;
export type RotateQrInput = z.infer<typeof rotateQrSchema>;
export type CheckInInput = z.infer<typeof checkInSchema>;
export type CheckOutInput = z.infer<typeof checkOutSchema>;
export type ManualAttendanceInput = z.infer<typeof manualAttendanceSchema>;
export type ManualCloseInput = z.infer<typeof manualCloseSchema>;
export type CorrectAttendanceInput = z.infer<typeof correctAttendanceSchema>;
export type VoidAttendanceInput = z.infer<typeof voidAttendanceSchema>;
export type AttendanceQueryInput = z.infer<typeof attendanceQuerySchema>;
export type ReportsQueryInput = z.infer<typeof reportsQuerySchema>;

