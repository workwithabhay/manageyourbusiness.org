import { Request, Response, NextFunction } from 'express';
import { PaymentService } from './payment.service';
import { CustomerPaymentReminderJob } from '../../jobs/customerPaymentReminder.job';
import { ResponseUtil } from '../../shared/utils/response';
import { CustomerModel } from '../customers/customer.model';
import { TenantRole } from '../../shared/enums/roles.enum';
import { ForbiddenError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import {
  recordManualPaymentSchema,
  createGatewayOrderSchema,
  verifyGatewayPaymentSchema,
  processRefundSchema,
  listPaymentsQuerySchema,
  cancelReceiptSchema,
  paymentAnalyticsQuerySchema
} from './payment.validation';

export class PaymentController {
  public static async recordManualPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = recordManualPaymentSchema.parse(req.body);
      const result = await PaymentService.recordManualPayment(
        req.tenantId!,
        req.user!._id,
        {
          ...validated,
          paymentDate: validated.paymentDate ? new Date(validated.paymentDate) : undefined
        }
      );
      return ResponseUtil.success(res, result, 'Payment recorded successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async createGatewayOrder(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createGatewayOrderSchema.parse(req.body);
      const result = await PaymentService.createGatewayOrder(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Gateway order created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async verifyGatewayPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = verifyGatewayPaymentSchema.parse(req.body);
      const result = await PaymentService.verifyGatewayPayment(req.tenantId!, {
        ...validated,
        userId: req.user?._id
      });
      return ResponseUtil.success(res, result, 'Payment verified and settled successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async handleWebhook(req: Request, res: Response, next: NextFunction) {
    try {
      const signature = (req.headers['x-razorpay-signature'] as string) || '';
      const rawBody = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
      const result = await PaymentService.processWebhook(rawBody, signature);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  }

  public static async processRefund(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = processRefundSchema.parse(req.body);
      const result = await PaymentService.processRefund(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, result, 'Payment refunded successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async listPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listPaymentsQuerySchema.parse(req.query);

      // IDOR Guard: If customer role, scope strictly to their own customerId
      if (req.membership?.role === TenantRole.CUSTOMER) {
        const customer = await CustomerModel.findOne({
          userId: req.user!._id,
          tenantId: req.tenantId!
        });
        if (!customer) {
          return ResponseUtil.success(res, [], 'Payments retrieved successfully', 200, {
            pagination: {
              total: 0,
              page: 1,
              pageSize: Number(query.limit) || 20,
              totalPages: 0
            }
          });
        }
        query.customerId = customer._id.toString();
      }

      const result = await PaymentService.listPayments(req.tenantId!, query);
      return ResponseUtil.success(res, result.data, 'Payments retrieved successfully', 200, {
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

  public static async getPaymentById(req: Request, res: Response, next: NextFunction) {
    try {
      const payment = await PaymentService.getPaymentById(
        req.tenantId!,
        req.params.id as string
      );

      // IDOR Guard: Customers can only view their own payments
      if (req.membership?.role === TenantRole.CUSTOMER) {
        const customer = await CustomerModel.findOne({
          userId: req.user!._id,
          tenantId: req.tenantId!
        });
        if (!customer || payment.customerId.toString() !== customer._id.toString()) {
          throw new ForbiddenError(
            'Access to other customer payments is forbidden',
            ErrorCodes.AUTH_FORBIDDEN
          );
        }
      }

      return ResponseUtil.success(res, payment, 'Payment retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getReceiptByPaymentId(req: Request, res: Response, next: NextFunction) {
    try {
      const receipt = await PaymentService.getReceiptByPaymentId(
        req.tenantId!,
        req.params.id as string
      );

      // IDOR Guard: Customers can only view their own receipts
      if (req.membership?.role === TenantRole.CUSTOMER) {
        const customer = await CustomerModel.findOne({
          userId: req.user!._id,
          tenantId: req.tenantId!
        });
        if (!customer || receipt.customerId.toString() !== customer._id.toString()) {
          throw new ForbiddenError(
            'Access to other customer receipts is forbidden',
            ErrorCodes.AUTH_FORBIDDEN
          );
        }
      }

      return ResponseUtil.success(res, receipt, 'Receipt retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async cancelReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = cancelReceiptSchema.parse(req.body);
      const receipt = await PaymentService.cancelReceipt(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.reason
      );
      return ResponseUtil.success(res, receipt, 'Receipt cancelled successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async getAnalytics(req: Request, res: Response, next: NextFunction) {
    try {
      const query = paymentAnalyticsQuerySchema.parse(req.query);
      const analytics = await PaymentService.getPaymentAnalytics(req.tenantId!, query);
      return ResponseUtil.success(res, analytics, 'Payment analytics retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async triggerReminders(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await CustomerPaymentReminderJob.execute();
      return ResponseUtil.success(res, result, 'Payment reminders executed successfully');
    } catch (err) {
      return next(err);
    }
  }
}
