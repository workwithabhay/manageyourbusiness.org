import { SaasSubscriptionModel } from '../modules/subscriptions/subscription.model';
import { SubscriptionEventModel } from '../modules/subscriptions/subscriptionEvent.model';
import { TenantModel } from '../modules/tenants/tenant.model';
import { UserModel } from '../modules/users/user.model';
import { SaasPlanModel } from '../modules/plans/plan.model';
import { EmailService } from '../integrations/email/email.service';
import { renderSubscriptionReminderEmail } from '../integrations/email/templates/subscriptionReminderTemplate';
import { SubscriptionStatus } from '../shared/enums/subscriptionStatus.enum';
import { logger } from '../observability/logger';
import { DistributedLock } from './jobLock.model';
import { ReminderClaimModel } from './reminderClaim.model';
import crypto from 'crypto';

export class SubscriptionReminderJob {
  /**
   * Evaluates active subscriptions and sends reminders for:
   * 7 days, 3 days, 1 day, and expiry-date (0 day).
   *
   * Multi-instance safe:
   * 1. Uses distributed job lock to prevent concurrent server executions.
   * 2. Uses atomic milestone claims (`ReminderClaimModel`) with compound unique constraints
   *    so duplicate emails can never be dispatched even if multiple processes race.
   * 3. Never sends an expiry-day reminder for subscriptions that have already expired.
   */
  public static async execute(): Promise<{ processedCount: number; sentCount: number; lockAcquired: boolean }> {
    const lockName = 'subscription_reminder_job';
    const instanceId = `worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    const { acquired, ownerId } = await DistributedLock.acquire(lockName, 300, instanceId);

    if (!acquired) {
      logger.info('Subscription reminder job skipped: lock already held by another server instance');
      return { processedCount: 0, sentCount: 0, lockAcquired: false };
    }

    logger.info({ instanceId }, 'Starting subscription reminder job with distributed lock');
    const now = new Date();
    let sentCount = 0;
    let processedCount = 0;

    try {
      // Find all subscriptions that are ACTIVE or TRIAL
      const subscriptions = await SaasSubscriptionModel.find({
        status: { $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIAL] }
      });

      for (const sub of subscriptions) {
        processedCount++;

        // Expiry check: DO NOT send reminders if subscription has already expired!
        if (now > sub.currentPeriodEnd || sub.status === SubscriptionStatus.EXPIRED) {
          continue;
        }

        const msRemaining = sub.currentPeriodEnd.getTime() - now.getTime();
        const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));

        // Determine applicable milestone
        let reminderMilestone: '7_DAY' | '3_DAY' | '1_DAY' | '0_DAY' | null = null;
        if (daysRemaining <= 0) {
          // Expiry day reminder (only if not already expired)
          reminderMilestone = '0_DAY';
        } else if (daysRemaining <= 1) {
          reminderMilestone = '1_DAY';
        } else if (daysRemaining <= 3) {
          reminderMilestone = '3_DAY';
        } else if (daysRemaining <= 7) {
          reminderMilestone = '7_DAY';
        }

        if (!reminderMilestone) {
          continue;
        }

        // Fast check: If already in local document cache, skip
        if (sub.remindersSent && sub.remindersSent.includes(reminderMilestone)) {
          continue;
        }

        // Multi-instance safe atomic claim
        let claim;
        try {
          claim = await ReminderClaimModel.create({
            subscriptionId: sub._id,
            tenantId: sub.tenantId,
            periodEnd: sub.currentPeriodEnd,
            milestone: reminderMilestone,
            status: 'CLAIMED',
            claimedAt: new Date()
          });
        } catch (err: unknown) {
          const isDuplicate = (err as { code?: number })?.code === 11000;
          if (isDuplicate) {
            // Another worker or server instance already claimed and sent this reminder
            continue;
          }
          logger.error({ err, subscriptionId: sub._id }, 'Failed to record atomic reminder claim');
          continue;
        }

        // Retrieve tenant and owner details
        const tenant = await TenantModel.findById(sub.tenantId);
        if (!tenant || tenant.status !== 'ACTIVE') {
          claim.status = 'FAILED';
          claim.error = 'Tenant inactive or not found';
          await claim.save();
          continue;
        }

        const owner = await UserModel.findById(tenant.ownerUserId);
        if (!owner || !owner.email) {
          claim.status = 'FAILED';
          claim.error = 'Owner email not found';
          await claim.save();
          continue;
        }

        const planName =
          sub.planType === 'TRIAL'
            ? 'Free Trial'
            : (await SaasPlanModel.findOne({ planId: sub.planId }))?.name || sub.planId;

        const expiryDateFormatted = sub.currentPeriodEnd.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric'
        });

        const emailContent = renderSubscriptionReminderEmail({
          businessName: tenant.name,
          planName,
          daysRemaining,
          expiryDateFormatted
        });

        // Dispatch email
        const sendResult = await EmailService.send(
          {
            to: owner.email,
            subject: emailContent.subject,
            html: emailContent.html,
            text: emailContent.text
          },
          `SUBSCRIPTION_REMINDER_${reminderMilestone}`
        );

        if (sendResult.success) {
          // Update atomic claim status
          claim.status = 'SENT';
          claim.sentAt = new Date();
          await claim.save();

          // Record in subscription document
          await SaasSubscriptionModel.findByIdAndUpdate(sub._id, {
            $addToSet: { remindersSent: reminderMilestone }
          });

          await SubscriptionEventModel.create({
            tenantId: tenant._id,
            subscriptionId: sub._id,
            eventType: 'SUBSCRIPTION_REMINDER_SENT',
            metadata: {
              milestone: reminderMilestone,
              daysRemaining,
              recipient: owner.email
            }
          });

          sentCount++;
        } else {
          claim.status = 'FAILED';
          claim.error = sendResult.error || 'Provider rejected email';
          await claim.save();
        }
      }
    } finally {
      await DistributedLock.release(lockName, ownerId);
      logger.info({ processedCount, sentCount }, 'Subscription reminder job finished and lock released');
    }

    return { processedCount, sentCount, lockAcquired: true };
  }
}
