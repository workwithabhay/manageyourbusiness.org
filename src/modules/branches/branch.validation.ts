import { z } from 'zod';
import { LocationPolicy } from '../../shared/enums/attendance.enum';

export const updateBranchGeofenceSchema = z.object({
  latitude: z.number().min(-90, 'Latitude must be between -90 and 90').max(90, 'Latitude must be between -90 and 90').optional(),
  longitude: z.number().min(-180, 'Longitude must be between -180 and 180').max(180, 'Longitude must be between -180 and 180').optional(),
  geofenceRadiusMeters: z.coerce.number().int().min(10, 'Radius must be at least 10m').max(50000, 'Radius cannot exceed 50km').optional(),
  maximumAllowedAccuracyMeters: z.coerce.number().int().min(5, 'Accuracy threshold must be at least 5m').max(5000, 'Accuracy threshold cannot exceed 5km').optional(),
  locationVerificationEnabled: z.boolean().optional(),
  allowManualOverride: z.boolean().optional(),
  locationPolicy: z.nativeEnum(LocationPolicy).optional()
});

export type UpdateBranchGeofenceInput = z.infer<typeof updateBranchGeofenceSchema>;

