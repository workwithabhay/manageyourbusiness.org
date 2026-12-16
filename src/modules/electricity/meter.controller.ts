import { Request, Response, NextFunction } from 'express';
import { MeterService } from './meter.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  createMeterSchema,
  updateMeterSchema,
  updateMeterStatusSchema,
  listMetersQuerySchema
} from './meter.validation';

export class MeterController {
  public static async registerMeter(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createMeterSchema.parse(req.body);
      const meter = await MeterService.registerMeter(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, meter, 'Electricity meter registered successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async listMeters(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listMetersQuerySchema.parse(req.query);
      const result = await MeterService.listMeters(req.tenantId!, query);
      return ResponseUtil.success(res, result.meters, 'Electricity meters retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async getMeterById(req: Request, res: Response, next: NextFunction) {
    try {
      const meter = await MeterService.getMeterById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, meter, 'Electricity meter retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updateMeter(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateMeterSchema.parse(req.body);
      const meter = await MeterService.updateMeter(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, meter, 'Electricity meter updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updateMeterStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { status } = updateMeterStatusSchema.parse(req.body);
      const meter = await MeterService.updateMeterStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        status
      );
      return ResponseUtil.success(res, meter, `Electricity meter status updated to ${status}`);
    } catch (err) {
      return next(err);
    }
  }
}

