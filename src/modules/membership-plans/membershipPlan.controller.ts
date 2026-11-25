import { Request, Response, NextFunction } from 'express';
import { MembershipPlanService } from './membershipPlan.service';
import { ResponseUtil } from '../../shared/utils/response';
import {
  createMembershipPlanSchema,
  updateMembershipPlanSchema,
  updatePlanStatusSchema,
  membershipPlanQuerySchema
} from './membershipPlan.validation';
import { PlanStatus } from '../../shared/enums/membershipPlan.enum';

export class MembershipPlanController {
  public static async createPlan(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = createMembershipPlanSchema.parse(req.body);
      const plan = await MembershipPlanService.createPlan(
        req.tenantId!,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, plan, 'Membership plan created successfully', 201);
    } catch (err) {
      return next(err);
    }
  }

  public static async getPlanById(req: Request, res: Response, next: NextFunction) {
    try {
      const plan = await MembershipPlanService.getPlanById(
        req.tenantId!,
        req.params.id as string
      );
      return ResponseUtil.success(res, plan, 'Membership plan retrieved successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async listPlans(req: Request, res: Response, next: NextFunction) {
    try {
      const query = membershipPlanQuerySchema.parse(req.query);
      const result = await MembershipPlanService.listPlans(req.tenantId!, query);
      return ResponseUtil.success(res, result.plans, 'Membership plans retrieved successfully', 200, {
        pagination: result.pagination
      });
    } catch (err) {
      return next(err);
    }
  }

  public static async updatePlan(req: Request, res: Response, next: NextFunction) {
    try {
      const validated = updateMembershipPlanSchema.parse(req.body);
      const plan = await MembershipPlanService.updatePlan(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        validated
      );
      return ResponseUtil.success(res, plan, 'Membership plan updated successfully');
    } catch (err) {
      return next(err);
    }
  }

  public static async updatePlanStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { status } = updatePlanStatusSchema.parse(req.body);
      const plan = await MembershipPlanService.updatePlanStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        status
      );
      return ResponseUtil.success(res, plan, `Membership plan status updated to ${status}`);
    } catch (err) {
      return next(err);
    }
  }

  public static async archivePlan(req: Request, res: Response, next: NextFunction) {
    try {
      const plan = await MembershipPlanService.updatePlanStatus(
        req.tenantId!,
        req.params.id as string,
        req.user!._id,
        PlanStatus.ARCHIVED
      );
      return ResponseUtil.success(res, plan, 'Membership plan archived successfully');
    } catch (err) {
      return next(err);
    }
  }
}
