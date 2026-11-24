import { Types } from 'mongoose';
import { SaasSubscriptionModel } from './subscription.model';
import { SaasPlanModel } from '../plans/plan.model';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';
import { SubscriptionExpiredError, ForbiddenError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export class EntitlementService {
  /**
   * Evaluates if a tenant has entitlement to a specific feature
   */
  public static async hasFeatureEntitlement(
    tenantId: string | Types.ObjectId,
    featureKey: string
  ): Promise<boolean> {
    const sub = await SaasSubscriptionModel.findOne({ tenantId }).sort({ createdAt: -1 });
    if (!sub || sub.status === SubscriptionStatus.EXPIRED || new Date() > sub.currentPeriodEnd) {
      return false;
    }

    // Trial has full access
    if (sub.planType === 'TRIAL') {
      return true;
    }

    const plan = await SaasPlanModel.findOne({ planId: sub.planId });
    if (!plan || !plan.entitlements) {
      return false;
    }

    return Boolean(plan.entitlements[featureKey]);
  }

  /**
   * Verifies if a tenant's current count is within plan limits
   */
  public static async assertWithinLimit(
    tenantId: string | Types.ObjectId,
    metricKey: 'maxMembers' | 'maxBranches',
    currentCount: number
  ): Promise<void> {
    const sub = await SaasSubscriptionModel.findOne({ tenantId }).sort({ createdAt: -1 });
    if (!sub || sub.status === SubscriptionStatus.EXPIRED || new Date() > sub.currentPeriodEnd) {
      throw new SubscriptionExpiredError();
    }

    // Trial grants standard generous limits
    if (sub.planType === 'TRIAL') {
      const trialLimit = metricKey === 'maxBranches' ? 5 : 200;
      if (currentCount >= trialLimit) {
        throw new ForbiddenError(
          `Trial limit of ${trialLimit} reached for ${metricKey}. Please upgrade to a commercial plan.`,
          ErrorCodes.SUBSCRIPTION_LIMIT_REACHED
        );
      }
      return;
    }

    const plan = await SaasPlanModel.findOne({ planId: sub.planId });
    if (!plan) return;

    const limit = (plan.entitlements[metricKey] as number) || 0;
    if (limit > 0 && currentCount >= limit) {
      throw new ForbiddenError(
        `Plan limit of ${limit} reached for ${metricKey}. Please upgrade your plan.`,
        ErrorCodes.SUBSCRIPTION_LIMIT_REACHED,
        { metricKey, limit, currentCount }
      );
    }
  }
}

