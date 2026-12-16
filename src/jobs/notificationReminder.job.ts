import crypto from 'crypto';
import { DistributedLock } from './jobLock.model';
import { CustomerMembershipModel } from '../modules/customer-memberships/customerMembership.model';
import { CustomerModel } from '../modules/customers/customer.model';
import { InvoiceModel } from '../modules/invoices/invoice.model';
import { AttendanceModel } from '../modules/attendance/attendance.model';
import { ReviewFeedbackModel } from '../modules/reviews/reviewFeedback.model';
import { SaasSubscriptionModel } from '../modules/subscriptions/subscription.model';
import { TenantModel } from '../modules/tenants/tenant.model';
import { NotificationService } from '../modules/notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../modules/notifications/notification.enums';
import { CustomerMembershipStatus } from '../shared/enums/customerMembership.enum';
import { InvoiceStatus } from '../shared/enums/invoice.enum';
import { AttendanceStatus } from '../shared/enums/attendance.enum';
import { FeedbackStatus } from '../shared/enums/review.enum';
import { SubscriptionStatus } from '../shared/enums/subscriptionStatus.enum';
import { TenantRole } from '../shared/enums/roles.enum';
import { logger } from '../observability/logger';

export class NotificationReminderJob {
  public static async execute(): Promise<{
    lockAcquired: boolean;
    membershipReminders: number;
    overdueInvoiceAlerts: number;
    incompleteAttendanceAlerts: number;
    unresolvedFeedbackAlerts: number;
    subscriptionAlerts: number;
    emailRetriesProcessed: number;
    emailRetriesSucceeded: number;
  }> {
    const lockName = 'notification_reminder_job';
    const instanceId = `notif_worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    const { acquired, ownerId } = await DistributedLock.acquire(lockName, 300, instanceId);

    const summary = {
      lockAcquired: acquired,
      membershipReminders: 0,
      overdueInvoiceAlerts: 0,
      incompleteAttendanceAlerts: 0,
      unresolvedFeedbackAlerts: 0,
      subscriptionAlerts: 0,
      emailRetriesProcessed: 0,
      emailRetriesSucceeded: 0
    };

    if (!acquired) {
      return summary;
    }

    const now = new Date();

    try {
      // 1. Retry pending/retrying email deliveries
      const retries = await NotificationService.processPendingRetries(50);
      summary.emailRetriesProcessed = retries.processed;
      summary.emailRetriesSucceeded = retries.succeeded;

      // 2. Membership expiry reminders (7d, 3d, tomorrow, today, expired)
      const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
      const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

      const memberships = await CustomerMembershipModel.find({
        status: {
          $in: [CustomerMembershipStatus.ACTIVE, CustomerMembershipStatus.EXPIRED]
        },
        endDate: {
          $gte: twoDaysAgo,
          $lte: sevenDaysFromNow
        }
      }).lean();

      for (const m of memberships) {
        const msDiff = m.endDate.getTime() - now.getTime();
        const daysLeft = Math.ceil(msDiff / (1000 * 60 * 60 * 24));

        let milestone: string | null = null;
        let label = '';
        let priority = NotificationPriority.MEDIUM;

        if (msDiff <= 0) {
          milestone = 'EXPIRED';
          label = 'has expired';
          priority = NotificationPriority.HIGH;
        } else if (daysLeft === 0) {
          milestone = '0_DAY';
          label = 'expires today';
          priority = NotificationPriority.HIGH;
        } else if (daysLeft === 1) {
          milestone = '1_DAY';
          label = 'expires tomorrow';
          priority = NotificationPriority.HIGH;
        } else if (daysLeft <= 3) {
          milestone = '3_DAY';
          label = `expires in ${daysLeft} days`;
          priority = NotificationPriority.MEDIUM;
        } else if (daysLeft <= 7) {
          milestone = '7_DAY';
          label = `expires in ${daysLeft} days`;
          priority = NotificationPriority.LOW;
        }

        if (!milestone) continue;

        const [customer, tenant] = await Promise.all([
          CustomerModel.findById(m.customerId).select('fullName').lean(),
          TenantModel.findById(m.tenantId).select('address.timezone').lean()
        ]);
        const tz = tenant?.address?.timezone || 'Asia/Kolkata';
        const formattedEnd = NotificationService.formatDateInTenantTimezone(m.endDate, tz);
        const customerName = customer?.fullName || 'Customer';
        const periodKey = m.endDate.toISOString().slice(0, 10);
        const baseKey = `mem_${m._id.toString()}_${periodKey}_${milestone}`;

        // Notify staff
        const staffRes = await NotificationService.trigger({
          tenantId: m.tenantId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType:
            milestone === 'EXPIRED'
              ? 'MEMBERSHIP_EXPIRED'
              : `MEMBERSHIP_EXPIRING_${milestone}`,
          priority,
          title: `Membership ${label}: ${customerName}`,
          message: `${customerName}'s ${m.planSnapshot.name} membership (${m.membershipNumber}) ${label} on ${formattedEnd}.`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `${baseKey}_staff`,
          metadata: {
            membershipId: m._id.toString(),
            customerId: m.customerId.toString(),
            milestone
          },
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
          }
        });

        // Notify customer
        const custRes = await NotificationService.trigger({
          tenantId: m.tenantId,
          branchId: m.branchId,
          category: NotificationCategory.MEMBERSHIP,
          eventType:
            milestone === 'EXPIRED'
              ? 'MEMBERSHIP_EXPIRED'
              : `MEMBERSHIP_EXPIRING_${milestone}`,
          priority,
          title: `Your membership ${label}`,
          message: `Your ${m.planSnapshot.name} membership (${m.membershipNumber}) ${label} on ${formattedEnd}. Renew on time to continue uninterrupted access.`,
          actionUrl: '/memberships',
          entityType: 'Membership',
          entityId: m._id.toString(),
          idempotencyKey: `${baseKey}_customer`,
          target: {
            type: 'CUSTOMER',
            customerId: m.customerId
          }
        });

        summary.membershipReminders += staffRes.inAppCreated + custRes.inAppCreated;
      }

      // 3. Overdue invoices & utility bills
      const overdueInvoices = await InvoiceModel.find({
        status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] },
        outstandingBalance: { $gt: 0 },
        dueDate: { $lt: now }
      })
        .limit(200)
        .lean();

      for (const inv of overdueInvoices) {
        const weekBucket = `${now.getUTCFullYear()}-W${Math.ceil(now.getUTCDate() / 7)}`;
        const amountStr = NotificationService.formatInrFromPaise(inv.outstandingBalance);
        const isElectricity = inv.lineItems?.some((li) =>
          /electricity|meter|utility/i.test(li.description)
        );
        const category = isElectricity
          ? NotificationCategory.ELECTRICITY
          : NotificationCategory.INVOICE;

        const staffRes = await NotificationService.trigger({
          tenantId: inv.tenantId,
          category,
          eventType: isElectricity ? 'ELECTRICITY_BILL_OVERDUE' : 'INVOICE_OVERDUE',
          priority: NotificationPriority.HIGH,
          title: `${isElectricity ? 'Electricity Bill' : 'Invoice'} Overdue: ${inv.invoiceNumber}`,
          message: `${inv.customerSnapshot.fullName} has an overdue balance of ${amountStr} on ${inv.invoiceNumber}.`,
          actionUrl: isElectricity ? '/electricity' : '/invoices',
          entityType: 'Invoice',
          entityId: inv._id.toString(),
          idempotencyKey: `inv_overdue_${inv._id.toString()}_${weekBucket}_staff`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT]
          }
        });

        const custRes = await NotificationService.trigger({
          tenantId: inv.tenantId,
          category,
          eventType: isElectricity ? 'ELECTRICITY_BILL_OVERDUE' : 'INVOICE_OVERDUE',
          priority: NotificationPriority.HIGH,
          title: `Payment Reminder: ${inv.invoiceNumber} is overdue`,
          message: `Your balance of ${amountStr} for ${inv.invoiceNumber} is overdue. Please settle it at your earliest convenience.`,
          actionUrl: isElectricity ? '/electricity' : '/invoices',
          entityType: 'Invoice',
          entityId: inv._id.toString(),
          idempotencyKey: `inv_overdue_${inv._id.toString()}_${weekBucket}_cust`,
          target: {
            type: 'CUSTOMER',
            customerId: inv.customerId
          }
        });

        summary.overdueInvoiceAlerts += staffRes.inAppCreated + custRes.inAppCreated;
      }

      // 4. Incomplete attendance sessions (> 16 hours open)
      const sixteenHoursAgo = new Date(now.getTime() - 16 * 60 * 60 * 1000);
      const staleOpenSessions = await AttendanceModel.find({
        status: AttendanceStatus.OPEN,
        checkedInAt: { $lte: sixteenHoursAgo }
      })
        .limit(100)
        .lean();

      for (const att of staleOpenSessions) {
        const custDoc = await CustomerModel.findById(att.customerId).select('fullName').lean();
        const res = await NotificationService.trigger({
          tenantId: att.tenantId,
          branchId: att.branchId,
          category: NotificationCategory.ATTENDANCE,
          eventType: 'ATTENDANCE_MISSING_CHECKOUT',
          priority: NotificationPriority.MEDIUM,
          title: 'Incomplete Attendance Session',
          message: `${custDoc?.fullName || 'A customer'} checked in over 16 hours ago and has not checked out yet.`,
          actionUrl: '/attendance',
          entityType: 'Attendance',
          entityId: att._id.toString(),
          idempotencyKey: `att_stale_${att._id.toString()}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
          }
        });
        summary.incompleteAttendanceAlerts += res.inAppCreated;
      }

      // 5. Unresolved feedback (> 48 hours still NEW or UNDER_REVIEW)
      const twoDaysOld = new Date(now.getTime() - 48 * 60 * 60 * 1000);
      const staleFeedbacks = await ReviewFeedbackModel.find({
        feedbackStatus: { $in: [FeedbackStatus.NEW, FeedbackStatus.UNDER_REVIEW] },
        submittedAt: { $lte: twoDaysOld }
      })
        .limit(100)
        .lean();

      for (const fb of staleFeedbacks) {
        const res = await NotificationService.trigger({
          tenantId: fb.tenantId,
          branchId: fb.branchId,
          category: NotificationCategory.REVIEW,
          eventType: 'FEEDBACK_UNRESOLVED',
          priority: fb.rating <= 2 ? NotificationPriority.HIGH : NotificationPriority.MEDIUM,
          title: `Unresolved ${fb.rating}-Star Feedback`,
          message: `Customer feedback from ${fb.customerName || 'a customer'} has remained unresolved for over 48 hours.`,
          actionUrl: '/reviews',
          entityType: 'ReviewFeedback',
          entityId: fb._id.toString(),
          idempotencyKey: `fb_unresolved_${fb._id.toString()}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
          }
        });
        summary.unresolvedFeedbackAlerts += res.inAppCreated;
      }

      // 6. Subscription & Trial in-app alerts (7d, 3d, 1d, expired)
      const subs = await SaasSubscriptionModel.find({
        status: {
          $in: [SubscriptionStatus.TRIAL, SubscriptionStatus.ACTIVE, SubscriptionStatus.EXPIRED]
        }
      })
        .limit(300)
        .lean();

      for (const sub of subs) {
        const msDiff = sub.currentPeriodEnd.getTime() - now.getTime();
        const daysLeft = Math.ceil(msDiff / (1000 * 60 * 60 * 24));
        const endKey = sub.currentPeriodEnd.toISOString().slice(0, 10);

        let milestone: string | null = null;
        let eventType = '';
        let title = '';
        let message = '';
        let priority = NotificationPriority.MEDIUM;

        if (msDiff <= 0 || sub.status === SubscriptionStatus.EXPIRED) {
          milestone = 'EXPIRED';
          eventType = 'SUBSCRIPTION_EXPIRED';
          title = 'Business Subscription Expired';
          message = 'Your ManageKaro subscription has expired. Renew your plan to keep full operations running.';
          priority = NotificationPriority.CRITICAL;
        } else if (daysLeft === 1) {
          milestone = '1_DAY';
          eventType =
            sub.status === SubscriptionStatus.TRIAL
              ? 'TRIAL_ENDING_TOMORROW'
              : 'SUBSCRIPTION_ENDING_TOMORROW';
          title = `${sub.status === SubscriptionStatus.TRIAL ? 'Trial' : 'Subscription'} ends tomorrow`;
          message = 'Your current plan period ends tomorrow. Upgrade or renew to prevent service interruption.';
          priority = NotificationPriority.HIGH;
        } else if (daysLeft <= 3) {
          milestone = '3_DAY';
          eventType =
            sub.status === SubscriptionStatus.TRIAL
              ? 'TRIAL_ENDING_3D'
              : 'SUBSCRIPTION_ENDING_3D';
          title = `${sub.status === SubscriptionStatus.TRIAL ? 'Trial' : 'Subscription'} ends in ${daysLeft} days`;
          message = `Your plan ends in ${daysLeft} days. Review your billing settings to renew early.`;
          priority = NotificationPriority.MEDIUM;
        } else if (daysLeft <= 7) {
          milestone = '7_DAY';
          eventType =
            sub.status === SubscriptionStatus.TRIAL
              ? 'TRIAL_ENDING_7D'
              : 'SUBSCRIPTION_ENDING_7D';
          title = `${sub.status === SubscriptionStatus.TRIAL ? 'Trial' : 'Subscription'} ends in ${daysLeft} days`;
          message = `Your plan ends in ${daysLeft} days.`;
          priority = NotificationPriority.LOW;
        }

        if (!milestone) continue;

        const res = await NotificationService.trigger({
          tenantId: sub.tenantId,
          category: NotificationCategory.SUBSCRIPTION,
          eventType,
          priority,
          title,
          message,
          actionUrl: '/settings',
          entityType: 'Subscription',
          entityId: sub._id.toString(),
          idempotencyKey: `sub_${sub._id.toString()}_${endKey}_${milestone}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN]
          }
        });
        summary.subscriptionAlerts += res.inAppCreated;
      }

      return summary;
    } catch (err) {
      logger.error({ err }, 'NotificationReminderJob execution failed');
      return summary;
    } finally {
      await DistributedLock.release(lockName, ownerId);
    }
  }
}
