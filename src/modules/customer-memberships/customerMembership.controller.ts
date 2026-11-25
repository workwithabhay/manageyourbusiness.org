import { Request, Response, NextFunction } from 'express';
import { CustomerMembershipService } from './customerMembership.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  createCustomerMembershipSchema,
  renewMembershipSchema,
  holdMembershipSchema,
  cancelMembershipSchema,
  listMembershipsQuerySchema
} from './customerMembership.validation';

export class CustomerMembershipController {
  public static async createMembership(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createCustomerMembershipSchema.parse(req.body);
      const result = await CustomerMembershipService.createMembership(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(
        res,
        result,
        'Customer membership created and invoice generated successfully',
        201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async listMemberships(req: Request, res: Response, next: NextFunction) {
    try {
      const query = listMembershipsQuerySchema.parse(req.query);
      const result = await CustomerMembershipService.listMemberships(req.tenantId!, query);
      return ResponseUtil.success(res, result.memberships, 'Memberships retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async getMembershipById(req: Request, res: Response, next: NextFunction) {
    try {
      const membership = await CustomerMembershipService.getMembershipById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, membership, 'Membership retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async renewMembership(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = renewMembershipSchema.parse(req.body);
      const result = await CustomerMembershipService.renewMembership(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(
        res,
        result,
        'Membership renewed and renewal invoice generated successfully',
        201
      );
    } catch (err) {
      return next(err);
    }
  }

  public static async holdMembership(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = holdMembershipSchema.parse(req.body);
      const membership = await CustomerMembershipService.holdMembership(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, membership, 'Membership placed on hold successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async reactivateMembership(req: Request, res: Response, next: NextFunction) {
    try {
      const membership = await CustomerMembershipService.reactivateMembership(
        req.tenantId!,
        req.params.id as string,
        req.user!._id
      );
      return ResponseUtil.success(res, membership, 'Membership reactivated and end date extended successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async cancelMembership(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = cancelMembershipSchema.parse(req.body);
      const membership = await CustomerMembershipService.cancelMembership(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, membership, 'Membership cancelled successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async generateNextBillingInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const targetPeriodIndex = req.body?.periodIndex ? Number(req.body.periodIndex) : undefined;
      const result = await CustomerMembershipService.generateNextBillingPeriodInvoice(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        targetPeriodIndex,
        req.body?.idempotencyKey
      );
      return ResponseUtil.success(
        res,
        result,
        `Invoice for billing period ${result.invoice?.billingPeriod?.periodIndex || result.membership.currentBillingPeriod.periodIndex} generated successfully`,
        201
      );
    } catch (err) {
      return next(err);
    }
  }
}
