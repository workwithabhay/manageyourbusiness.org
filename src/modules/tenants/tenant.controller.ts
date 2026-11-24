import { Request, Response, NextFunction } from 'express';
import { TenantService } from './tenant.service';
import { ResponseUtil } from '../../shared/utils/response';

export class TenantController {
  public static async getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const profile = await TenantService.getBusinessProfile(req.tenantId!);
      ResponseUtil.success(res, profile, 'Business profile retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async updateProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const updated = await TenantService.updateBusinessProfile(req.tenantId!, req.body, {
        id: req.user!._id.toString(),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, updated, 'Business profile updated successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getContext(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const context = await TenantService.getBusinessContext(req.user!._id, req.tenantId!);
      ResponseUtil.success(res, context, 'Business context retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }
}

