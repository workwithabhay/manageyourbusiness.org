import { Request, Response, NextFunction } from 'express';
import { AttendanceService } from './attendance.service';
import { AttendanceQrService } from './attendanceQr.service';
import { CustomerDeviceService } from './customerDevice.service';
import { z } from 'zod';
import { ResponseUtil } from '../../shared/utils/response';
import {
  validateQrSchema,
  createQrSchema,
  rotateQrSchema,
  checkInSchema,
  checkOutSchema,
  manualAttendanceSchema,
  manualCloseSchema,
  correctAttendanceSchema,
  voidAttendanceSchema,
  attendanceQuerySchema,
  reportsQuerySchema
} from './attendance.validation';

export class AttendanceController {
  // ==========================================
  // QR Code Management (Staff)
  // ==========================================

  public static async createQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createQrSchema.parse(req.body);
      const result = await AttendanceQrService.createOrGetActiveQr(
        req.tenantId!,
        validated.branchId,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Attendance QR generated successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async rotateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = rotateQrSchema.parse(req.body);
      const result = await AttendanceQrService.rotateQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Attendance QR rotated successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async deactivateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await AttendanceQrService.deactivateQr(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, result, 'Attendance QR deactivated successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async listQrs(req: Request, res: Response, next: NextFunction) {
    try {
      const branchId = req.query.branchId as string | undefined;
      const qrs = await AttendanceQrService.listQrs(req.tenantId!, branchId);
      return ResponseUtil.success(res, qrs, 'Attendance QRs retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getQrById(req: Request, res: Response, next: NextFunction) {
    try {
      const qr = await AttendanceQrService.getQrById(req.tenantId!, req.params.id as string);
      return ResponseUtil.success(res, qr, 'Attendance QR details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  // ==========================================
  // Customer Attendance (Self-Service)
  // ==========================================

  public static async validateQr(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = validateQrSchema.parse(req.body);
      const result = await AttendanceQrService.validateQrForCustomer(req.tenantId!, validated.qrToken);
      return ResponseUtil.success(res, result, 'Attendance QR code is valid');
    } catch (err) {
      return next(err);
    }
  }

  public static async checkIn(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = checkInSchema.parse(req.body);
      const attendance = await AttendanceService.checkIn(
        req.tenantId!,
        req.user!,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          requestId: req.headers['x-request-id'] as string
        }
      );
      return ResponseUtil.success(res, attendance, 'Check-in successful. Welcome!', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async checkOut(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = checkOutSchema.parse(req.body);
      const attendance = await AttendanceService.checkOut(
        req.tenantId!,
        req.user!,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          requestId: req.headers['x-request-id'] as string
        }
      );
      return ResponseUtil.success(res, attendance, 'Check-out successful. Have a great day!', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async getMyCurrent(req: Request, res: Response, next: NextFunction) {
    try {
      const session = await AttendanceService.getMyCurrentSession(req.tenantId!, req.user!);
      return ResponseUtil.success(res, session, 'Current attendance session retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getMyHistory(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const result = await AttendanceService.getMyHistory(req.tenantId!, req.user!, { page, limit });
      return ResponseUtil.success(res, result.attendance, 'Attendance history retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  // ==========================================
  // Business Staff Views & History
  // ==========================================

  public static async getCurrentAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const branchId = req.query.branchId as string | undefined;
      const result = await AttendanceService.getCurrentAttendance(req.tenantId!, branchId);
      return ResponseUtil.success(res, result, 'Currently inside attendees retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async listAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = attendanceQuerySchema.parse(req.query);
      const result = await AttendanceService.listAttendance(req.tenantId!, validated);
      return ResponseUtil.success(res, result.attendance, 'Attendance logs retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async getAttendanceById(req: Request, res: Response, next: NextFunction) {
    try {
      const attendance = await AttendanceService.getAttendanceById(req.tenantId!, req.params.id as string);
      return ResponseUtil.success(res, attendance, 'Attendance details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getReportsSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = reportsQuerySchema.parse(req.query);
      const summary = await AttendanceService.getReportsSummary(req.tenantId!, validated);
      return ResponseUtil.success(res, summary, 'Attendance report summary generated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getCustomerAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const result = await AttendanceService.listAttendance(req.tenantId!, {
        customerId: req.params.id as string,
        page,
        limit
      });
      return ResponseUtil.success(res, result.attendance, 'Customer attendance logs retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  // ==========================================
  // Manual Attendance & Corrections
  // ==========================================

  public static async createManualAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = manualAttendanceSchema.parse(req.body);
      const attendance = await AttendanceService.createManualAttendance(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, attendance, 'Manual attendance created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async manualCloseSession(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = manualCloseSchema.parse(req.body);
      const attendance = await AttendanceService.manualCloseSession(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, attendance, 'Attendance session closed manually', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async correctAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = correctAttendanceSchema.parse(req.body);
      const attendance = await AttendanceService.correctAttendance(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, attendance, 'Attendance record corrected successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  public static async voidAttendance(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = voidAttendanceSchema.parse(req.body);
      const attendance = await AttendanceService.voidAttendance(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, attendance, 'Attendance record voided successfully', 200);
    } catch (err) {
      return next(err);
    }
  }

  // ==========================================
  // Customer Device Management (Staff)
  // ==========================================

  public static async listDevices(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await CustomerDeviceService.listDevices(req.tenantId!, {
        customerId: req.query.customerId as string | undefined,
        status: req.query.status as string | undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20
      });
      return ResponseUtil.success(res, result.devices, 'Customer devices retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async issueDeviceEnrollmentCode(req: Request, res: Response, next: NextFunction) {
    try {
      const body = z
        .object({
          customerId: z.string().min(1),
          replaceExisting: z.boolean().optional()
        })
        .parse(req.body);
      const result = await CustomerDeviceService.issueEnrollmentCode(
        req.tenantId!,
        body.customerId,
        req.user!._id,
        body.replaceExisting ?? true
      );
      return ResponseUtil.success(res, result, 'Device enrollment code issued successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async blockDevice(req: Request, res: Response, next: NextFunction) {
    try {
      const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
      const device = await CustomerDeviceService.updateDeviceStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        'BLOCKED',
        body.reason
      );
      return ResponseUtil.success(res, device.toJSON(), 'Customer device blocked successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async revokeDevice(req: Request, res: Response, next: NextFunction) {
    try {
      const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
      const device = await CustomerDeviceService.updateDeviceStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        'REVOKED',
        body.reason
      );
      return ResponseUtil.success(res, device.toJSON(), 'Customer device revoked successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async rotateDevice(req: Request, res: Response, next: NextFunction) {
    try {
      const body = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
      const result = await CustomerDeviceService.rotateDevice(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        body.reason
      );
      return ResponseUtil.success(res, result, 'Device credential rotated and replacement code issued');
    } catch (err) {
      return next(err);
    }
  }
}

