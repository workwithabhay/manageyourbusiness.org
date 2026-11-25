import { Request, Response, NextFunction } from 'express';
import { CustomerService } from './customer.service';
import { ResponseUtil } from '../../shared/utils/response';
import { CustomerMembershipModel } from '../customer-memberships/customerMembership.model';
import { InvoiceModel } from '../invoices/invoice.model';
import {
  createCustomerSchema,
  updateCustomerSchema,
  updateCustomerStatusSchema,
  listCustomersQuerySchema
} from './customer.validation';
import { RegistrationSource } from '../../shared/enums/customerStatus.enum';

export class CustomerController {
  public static async listCustomers(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listCustomersQuerySchema.parse(req.query);
      const result = await CustomerService.listCustomers(req.tenantId!, query);
      return ResponseUtil.success(
        res,
        result.customers,
        'Customers retrieved successfully',
        200,
        { pagination: result.pagination }
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async getCustomerById(req: Request, res: Response, next: NextFunction) {
    try {
      const customer = await CustomerService.getCustomerById(req.tenantId!, req.params.id as string);
      
      const [memberships, invoices] = await Promise.all([
        CustomerMembershipModel.find({
          tenantId: req.tenantId!,
          customerId: customer._id
        }).sort({ createdAt: -1 }),
        InvoiceModel.find({
          tenantId: req.tenantId!,
          customerId: customer._id
        }).sort({ issueDate: -1 })
      ]);

      const data = {
        ...customer.toObject(),
        memberships,
        invoices
      };

      return ResponseUtil.success(res, data, 'Customer details retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async createCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createCustomerSchema.parse(req.body);
      const customer = await CustomerService.createCustomer(
        req.tenantId!,
        {
          ...validated,
          registrationSource: RegistrationSource.MANUAL,
          createdBy: req.user!._id
        },
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, customer, 'Customer created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async updateCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateCustomerSchema.parse(req.body);
      const customer = await CustomerService.updateCustomer(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, customer, 'Customer updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updateCustomerStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateCustomerStatusSchema.parse(req.body);
      const customer = await CustomerService.updateCustomerStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated.status,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, customer, 'Customer status updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async archiveCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const customer = await CustomerService.archiveCustomer(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          requestId: res.locals.requestId
        }
      );
      return ResponseUtil.success(res, customer, 'Customer archived successfully');
    } catch (err) {
      return next(err);
    }
  }
}
