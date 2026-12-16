import { Request, Response, NextFunction } from 'express';
import { CustomChargeService } from './customCharge.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  createCustomChargeSchema,
  updateCustomChargeSchema,
  customChargeQuerySchema,
  assignCustomChargeSchema
} from './customCharge.validation';

export class CustomChargeController {
  public static async createCharge(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createCustomChargeSchema.parse(req.body);
      const charge = await CustomChargeService.createCharge(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, charge, 'Custom charge created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async getChargeById(req: Request, res: Response, next: NextFunction) {
    try {
      const charge = await CustomChargeService.getChargeById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, charge, 'Custom charge retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async listCharges(req: Request, res: Response, next: NextFunction) {
    try {
      const query = customChargeQuerySchema.parse(req.query);
      const result = await CustomChargeService.listCharges(req.tenantId!, query);
      return ResponseUtil.success(res, result.charges, 'Custom charges retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async updateCharge(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateCustomChargeSchema.parse(req.body);
      const charge = await CustomChargeService.updateCharge(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, charge, 'Custom charge updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async deactivateCharge(req: Request, res: Response, next: NextFunction) {
    try {
      const charge = await CustomChargeService.deactivateCharge(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, charge, 'Custom charge deactivated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async assignCharge(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = assignCustomChargeSchema.parse(req.body);
      const result = await CustomChargeService.assignChargeToCustomer(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(
        res,
        result,
        'Custom charge assigned and invoice generated successfully',
        result.isIdempotentReplay ? 200 : 201
      );
    } catch (err) {
      return next(err);
    }
  }
}
