import { Request, Response, NextFunction } from 'express';
import { MeterReadingService } from './meterReading.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  recordMeterReadingSchema,
  correctMeterReadingSchema,
  listMeterReadingsQuerySchema
} from './meterReading.validation';

export class MeterReadingController {
  public static async recordReading(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = recordMeterReadingSchema.parse(req.body);
      const reading = await MeterReadingService.recordReading(
        req.tenantId!,
        req.user!._id,
        {
          ...validated,
          readingDate: validated.readingDate ? new Date(validated.readingDate) : undefined
        }
      );
      return ResponseUtil.success(res, reading, 'Meter reading recorded successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async confirmReading(req: Request, res: Response, next: NextFunction) {
    try {
      const reading = await MeterReadingService.confirmReading(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, reading, 'Meter reading confirmed successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async generateInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await MeterReadingService.generateInvoiceForReading(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, result, 'Invoice generated for meter reading successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async listReadings(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listMeterReadingsQuerySchema.parse(req.query);
      const result = await MeterReadingService.listReadings(req.tenantId!, query);
      return ResponseUtil.success(res, result.data, 'Meter readings retrieved successfully', 200, {
        pagination: {
          total: result.total,
          page: result.page,
          pageSize: result.limit,
          totalPages: result.totalPages
        }
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async getReadingById(req: Request, res: Response, next: NextFunction) {
    try {
      const reading = await MeterReadingService.getReadingById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, reading, 'Meter reading retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async correctReading(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = correctMeterReadingSchema.parse(req.body);
      const reading = await MeterReadingService.correctReading(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, reading, 'Meter reading corrected successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getAnalytics(req: Request, res: Response, next: NextFunction) {
    try {
      const analytics = await MeterReadingService.getAnalytics(req.tenantId!);
      return ResponseUtil.success(res, analytics, 'Electricity billing analytics retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }
}
