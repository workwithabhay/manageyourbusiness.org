import { Request, Response, NextFunction } from 'express';
import { SaasSubscriptionModel } from '../modules/subscriptions/subscription.model';
import { SubscriptionStatus } from '../shared/enums/subscriptionStatus.enum';
import { ForbiddenError, SubscriptionExpiredError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole } from '../shared/enums/roles.enum';

/**
 * Subscription Guard:
 * Enforces active commercial plan or trial eligibility.
 * If expired, denies access to protected operational features with 403 SUBSCRIPTION_EXPIRED,
 * while allowing account and billing renewal endpoints to function.
 */
export const subscriptionGuard = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // Super Admins acting under platform session bypass subscription restrictions
    if (req.user?.platformRole === PlatformRole.SUPER_ADMIN && req.role === PlatformRole.SUPER_ADMIN) {
      return next();
    }

    const tenantId = req.tenant?._id || req.tenantId;
    if (!tenantId) {
      throw new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND);
    }

    const subscription = await SaasSubscriptionModel.findOne({
      tenantId
    }).sort({ createdAt: -1 });

    if (!subscription) {
      throw new SubscriptionExpiredError(
        'No active subscription found for this business. Please choose a plan.'
      );
    }

    const now = new Date();
    if (
      subscription.status === SubscriptionStatus.EXPIRED ||
      now > subscription.currentPeriodEnd
    ) {
      if (subscription.status !== SubscriptionStatus.EXPIRED) {
        subscription.status = SubscriptionStatus.EXPIRED;
        await subscription.save();
      }
      throw new SubscriptionExpiredError(
        'Your subscription or trial period has expired. Please renew your plan to continue accessing operations.'
      );
    }

    if (subscription.status === SubscriptionStatus.SUSPENDED) {
      throw new ForbiddenError(
        'Your subscription has been suspended.',
        ErrorCodes.SUBSCRIPTION_SUSPENDED
      );
    }

    next();
  } catch (error) {
    next(error);
  }
};
