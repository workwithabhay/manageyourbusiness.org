import { Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { BranchModel } from './branch.model';
import { ResponseUtil } from '../../shared/utils/response';
import { NotFoundError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { updateBranchGeofenceSchema } from './branch.validation';
import { LocationPolicy } from '../../shared/enums/attendance.enum';

export class BranchController {
  public static async listBranches(req: Request, res: Response, next: NextFunction) {
    try {
      const tId = new Types.ObjectId(req.tenantId!.toString());
      const branches = await BranchModel.find({ tenantId: tId }).sort({ isDefault: -1, createdAt: 1 });
      return ResponseUtil.success(res, branches, 'Branches retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getBranchById(req: Request, res: Response, next: NextFunction) {
    try {
      const tId = new Types.ObjectId(req.tenantId!.toString());
      const branchId = req.params.id as string;

      if (!Types.ObjectId.isValid(branchId)) {
        throw new ValidationError('Invalid branch ID format.');
      }

      const branch = await BranchModel.findOne({ _id: new Types.ObjectId(branchId), tenantId: tId });
      if (!branch) {
        throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }

      return ResponseUtil.success(res, branch, 'Branch retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updateGeofence(req: Request, res: Response, next: NextFunction) {
    try {
      const tId = new Types.ObjectId(req.tenantId!.toString());
      const branchId = req.params.id as string;

      if (!Types.ObjectId.isValid(branchId)) {
        throw new ValidationError('Invalid branch ID format.');
      }

      const validated = updateBranchGeofenceSchema.parse(req.body);

      const branch = await BranchModel.findOne({ _id: new Types.ObjectId(branchId), tenantId: tId });
      if (!branch) {
        throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }

      const previousGeofence = branch.geofence ? JSON.parse(JSON.stringify(branch.geofence)) : {};

      // Ensure latitude and longitude are paired if either is provided
      const nextLat = validated.latitude !== undefined ? validated.latitude : branch.geofence?.latitude;
      const nextLon = validated.longitude !== undefined ? validated.longitude : branch.geofence?.longitude;
      if ((nextLat !== undefined && nextLon === undefined) || (nextLat === undefined && nextLon !== undefined)) {
        throw new ValidationError('Both latitude and longitude must be provided together.');
      }

      if (validated.latitude !== undefined) branch.geofence.latitude = validated.latitude;
      if (validated.longitude !== undefined) branch.geofence.longitude = validated.longitude;
      if (validated.geofenceRadiusMeters !== undefined) {
        branch.geofence.geofenceRadiusMeters = validated.geofenceRadiusMeters;
      }
      if (validated.maximumAllowedAccuracyMeters !== undefined) {
        branch.geofence.maximumAllowedAccuracyMeters = validated.maximumAllowedAccuracyMeters;
      }
      if (validated.locationPolicy !== undefined) {
        branch.geofence.locationPolicy = validated.locationPolicy;
        if (validated.locationPolicy === LocationPolicy.DISABLED) {
          branch.geofence.locationVerificationEnabled = false;
        } else if (validated.locationVerificationEnabled === undefined) {
          branch.geofence.locationVerificationEnabled = true;
        }
      }
      if (validated.locationVerificationEnabled !== undefined) {
        branch.geofence.locationVerificationEnabled = validated.locationVerificationEnabled;
      }
      if (validated.allowManualOverride !== undefined) {
        branch.geofence.allowManualOverride = validated.allowManualOverride;
      }

      await branch.save();

      await AuditService.log({
        actorId: req.user!._id,
        actorType: 'USER',
        tenantId: tId,
        action: 'BRANCH_GEOFENCE_UPDATED',
        resourceType: 'Branch',
        resourceId: branch._id.toString(),
        metadata: {
          previousGeofence,
          newGeofence: branch.geofence ? JSON.parse(JSON.stringify(branch.geofence)) : {}
        }
      });

      return ResponseUtil.success(res, branch, 'Branch geofence configuration updated successfully');
    } catch (err) {
      return next(err);
    }
  }
}

