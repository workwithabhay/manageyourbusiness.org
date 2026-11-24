import { Types } from 'mongoose';
import { SaasSubscriptionModel } from './subscription.model';
import { SubscriptionEventModel } from './subscriptionEvent.model';
import { SaasPlanModel } from '../plans/plan.model';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';
import { NotFoundError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import crypto from 'crypto';

export class SubscriptionService {
  /**
   * Gets current tenant subscription status, active billing period, and days remaining
   */
  public static async getCurrentSubscription(tenantId: string | Types.ObjectId) {
    const subscription = await SaasSubscriptionModel.findOne({ tenantId }).sort({
      createdAt: -1
    });

    if (!subscription) {
      throw new NotFoundError(
        'No subscription found for this business.',
        ErrorCodes.SUBSCRIPTION_NOT_FOUND
      );
    }

    const now = new Date();
    const isExpired =
      subscription.status === SubscriptionStatus.EXPIRED ||
      now > subscription.currentPeriodEnd;

    const remainingDays = Math.max(
      0,
      Math.ceil(
        (subscription.currentPeriodEnd.getTime() - now.getTime()) /
          (1000 * 60 * 60 * 24)
      )
    );

    let planDetails = null;
    if (subscription.planType === 'PAID') {
      planDetails = await SaasPlanModel.findOne({ planId: subscription.planId });
    }

    return {
      id: subscription._id,
      tenantId: subscription.tenantId,
      planId: subscription.planId,
      planType: subscription.planType,
      status: isExpired ? SubscriptionStatus.EXPIRED : subscription.status,
      startDate: subscription.startDate,
      endDate: subscription.endDate,
      trialEndsAt: subscription.trialEndsAt,
      currentPeriodStart: subscription.currentPeriodStart,
      currentPeriodEnd: subscription.currentPeriodEnd,
      remainingDays,
      isExpired,
      planDetails
    };
  }

  /**
   * Lists all available active plans from database
   */
  public static async listActivePlans() {
    return SaasPlanModel.find({ isActive: true }).sort({ displayOrder: 1 });
  }

  /**
   * Retrieves subscription history and audit events
   */
  public static async getSubscriptionHistory(tenantId: string | Types.ObjectId) {
    const [subscriptions, events] = await Promise.all([
      SaasSubscriptionModel.find({ tenantId }).sort({ createdAt: -1 }),
      SubscriptionEventModel.find({ tenantId }).sort({ createdAt: -1 })
    ]);

    return { subscriptions, events };
  }

  /**
   * Creates a legitimate checkout intent / payment record
   * DOES NOT mark payment successful without verified provider confirmation!
   */
  public static async createCheckoutIntent(
    tenantId: string | Types.ObjectId,
    planId: string,
    actor: { id: string; ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const plan = await SaasPlanModel.findOne({ planId: planId.toLowerCase().trim(), isActive: true });
    if (!plan) {
      throw new NotFoundError(
        `Plan '${planId}' does not exist or is inactive.`,
        ErrorCodes.PLAN_NOT_FOUND
      );
    }

    // Generate unique order receipt reference
    const orderReceipt = `rcpt_${tenantId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const orderId = `order_${crypto.randomBytes(12).toString('hex')}`;

    // Record checkout intent event
    await SubscriptionEventModel.create({
      tenantId: new Types.ObjectId(String(tenantId)),
      subscriptionId: new Types.ObjectId(), // placeholder for future subscription linkage
      eventType: 'CHECKOUT_INTENT_CREATED',
      metadata: {
        orderId,
        orderReceipt,
        planId: plan.planId,
        amountPaise: plan.amountPaise,
        currency: plan.currency,
        status: 'PAYMENT_PENDING'
      }
    });

    await AuditService.log({
      actorId: actor.id,
      actorType: 'USER',
      tenantId: String(tenantId),
      action: 'SUBSCRIPTION_CHECKOUT_INTENT_CREATED',
      resourceType: 'SaasPlan',
      resourceId: plan.planId,
      requestId: actor.requestId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { orderId, amountPaise: plan.amountPaise, currency: plan.currency }
    });

    return {
      orderId,
      receipt: orderReceipt,
      planId: plan.planId,
      planName: plan.name,
      amountPaise: plan.amountPaise,
      amountRupees: plan.amountPaise / 100,
      currency: plan.currency,
      durationDays: plan.durationDays,
      status: 'PAYMENT_PENDING',
      message: 'Checkout intent created. Proceed to payment verification upon gateway confirmation.'
    };
  }
}

