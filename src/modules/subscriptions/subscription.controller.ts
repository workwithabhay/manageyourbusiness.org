import { Request, Response, NextFunction } from 'express';
import { SubscriptionService } from './subscription.service';
import { ResponseUtil } from '../../shared/utils/response';

export class SubscriptionController {
  public static async getCurrentSubscription(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const current = await SubscriptionService.getCurrentSubscription(req.tenantId!);
      ResponseUtil.success(res, current, 'Subscription status retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getPlans(_req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const plans = await SubscriptionService.listActivePlans();
      ResponseUtil.success(res, plans, 'SaaS plans retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async getHistory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const history = await SubscriptionService.getSubscriptionHistory(req.tenantId!);
      ResponseUtil.success(res, history, 'Subscription history retrieved successfully', 200);
    } catch (error) {
      next(error);
    }
  }

  public static async createCheckoutIntent(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const { planId } = req.body;
      const intent = await SubscriptionService.createCheckoutIntent(req.tenantId!, planId, {
        id: req.user!._id.toString(),
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestId: res.locals.requestId
      });
      ResponseUtil.success(res, intent, intent.message, 201);
    } catch (error) {
      next(error);
    }
  }
}

