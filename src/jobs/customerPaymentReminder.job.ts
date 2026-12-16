import { InvoiceModel } from '../modules/invoices/invoice.model';
import { CustomerModel } from '../modules/customers/customer.model';
import { TenantModel } from '../modules/tenants/tenant.model';
import { CustomerPaymentReminderClaimModel } from '../modules/payments/customerPaymentReminderClaim.model';
import { PaymentService } from '../modules/payments/payment.service';
import { PaymentMethodService } from '../modules/payments/paymentMethod.service';
import { ManualUpiService } from '../modules/payments/manualUpi.service';
import { EmailService } from '../integrations/email/email.service';
import { CustomerReminderMilestone } from '../shared/enums/payment.enum';
import { InvoiceStatus } from '../shared/enums/invoice.enum';
import { DistributedLock } from './jobLock.model';
import { logger } from '../observability/logger';
import crypto from 'crypto';

export class CustomerPaymentReminderJob {
  /**
   * Evaluates unpaid/overdue customer invoices across tenants and sends reminders for:
   * - 3 days before due date
   * - 1 day before due date
   * - On due date
   * - 1 day overdue
   * - 2 days overdue
   * - 3 days overdue
   * - 7+ days overdue (marks customer as defaulter)
   *
   * Multi-instance safe:
   * 1. Distributed lock to prevent multiple worker collisions.
   * 2. Atomic compound unique index on CustomerPaymentReminderClaimModel { tenantId, invoiceId, milestone }.
   */
  public static async execute(): Promise<{ processedCount: number; sentCount: number; defaultersMarked: number; lockAcquired: boolean }> {
    const lockName = 'customer_payment_reminder_job';
    const instanceId = `worker_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
    const { acquired, ownerId } = await DistributedLock.acquire(lockName, 300, instanceId);

    if (!acquired) {
      logger.info('Customer payment reminder job skipped: lock already held by another server instance');
      return { processedCount: 0, sentCount: 0, defaultersMarked: 0, lockAcquired: false };
    }

    logger.info({ instanceId }, 'Starting customer payment reminder job with distributed lock');
    const now = new Date();
    let sentCount = 0;
    let processedCount = 0;
    let defaultersMarked = 0;

    try {
      // Find all invoices with outstanding balances that are not paid or void
      const invoices = await InvoiceModel.find({
        status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] },
        outstandingBalance: { $gt: 0 }
      });

      for (const invoice of invoices) {
        processedCount++;

        const msDiff = invoice.dueDate.getTime() - now.getTime();
        const daysDiff = msDiff / (1000 * 60 * 60 * 24);

        let milestone: CustomerReminderMilestone | null = null;

        if (daysDiff > 0) {
          // Pre-due reminders
          const daysUntilDue = Math.ceil(daysDiff);
          if (daysUntilDue === 1) {
            milestone = CustomerReminderMilestone.ONE_DAY_BEFORE;
          } else if (daysUntilDue <= 3 && daysUntilDue > 1) {
            milestone = CustomerReminderMilestone.THREE_DAY_BEFORE;
          }
        } else {
          // Due date or overdue
          const daysOverdue = Math.floor(Math.abs(daysDiff));
          if (daysOverdue >= 7) {
            milestone = CustomerReminderMilestone.SEVEN_DAY_DEFAULTER;
          } else if (daysOverdue >= 3) {
            milestone = CustomerReminderMilestone.THREE_DAY_OVERDUE;
          } else if (daysOverdue >= 2) {
            milestone = CustomerReminderMilestone.TWO_DAY_OVERDUE;
          } else if (daysOverdue >= 1) {
            milestone = CustomerReminderMilestone.ONE_DAY_OVERDUE;
          } else {
            milestone = CustomerReminderMilestone.DUE_DATE;
          }
        }

        if (!milestone) {
          continue;
        }

        // Multi-instance atomic claim check with crashed worker recovery
        let claim;
        try {
          claim = await CustomerPaymentReminderClaimModel.create({
            tenantId: invoice.tenantId,
            customerId: invoice.customerId,
            invoiceId: invoice._id,
            milestone,
            channel: 'EMAIL',
            status: 'CLAIMED',
            claimedAt: new Date()
          });
        } catch (err: any) {
          if (err.code === 11000) {
            // Recover from crashed worker: if claim is CLAIMED and was created > 10m ago, reclaim it
            const existingClaim = await CustomerPaymentReminderClaimModel.findOne({
              tenantId: invoice.tenantId,
              invoiceId: invoice._id,
              milestone
            });

            const claimTime =
              existingClaim?.claimedAt?.getTime() ||
              (existingClaim as any)?.createdAt?.getTime() ||
              0;

            if (
              existingClaim &&
              existingClaim.status === 'CLAIMED' &&
              claimTime > 0 &&
              Date.now() - claimTime > 10 * 60 * 1000
            ) {
              existingClaim.claimedAt = new Date();
              await existingClaim.save();
              claim = existingClaim;
            } else {
              continue;
            }
          } else {
            logger.error({ err, invoiceId: invoice._id, milestone }, 'Failed to record atomic reminder claim');
            continue;
          }
        }

        // Pre-dispatch check: ensure invoice was not settled or voided concurrently
        const freshInvoice = await InvoiceModel.findById(invoice._id);
        if (
          !freshInvoice ||
          freshInvoice.status === InvoiceStatus.PAID ||
          freshInvoice.status === InvoiceStatus.VOID ||
          freshInvoice.outstandingBalance <= 0
        ) {
          claim.status = 'SENT';
          claim.sentAt = new Date();
          claim.error = 'Skipped: invoice settled or voided prior to dispatch';
          await claim.save();
          continue;
        }

        // If 7 days overdue, mark customer as defaulter
        if (milestone === CustomerReminderMilestone.SEVEN_DAY_DEFAULTER) {
          await PaymentService.markCustomerDefaulter(
            invoice.tenantId,
            invoice.customerId,
            `Invoice ${invoice.invoiceNumber} is 7+ days overdue with outstanding balance of ${invoice.outstandingBalance} paise`,
            'SYSTEM'
          );
          defaultersMarked++;
        }

        // Fetch customer and tenant details for email dispatch
        try {
          const [customer, tenant] = await Promise.all([
            CustomerModel.findOne({ _id: invoice.customerId, tenantId: invoice.tenantId }),
            TenantModel.findById(invoice.tenantId)
          ]);

          if (customer && customer.email) {
            const balanceInRupees = (invoice.outstandingBalance / 100).toFixed(2);
            const businessName = tenant ? tenant.name : 'Your Business';
            const subject = `Payment Reminder: Invoice ${invoice.invoiceNumber} - ₹${balanceInRupees}`;

            let paymentUrl: string | undefined;
            try {
              const activeUpi = await PaymentMethodService.resolveActiveMethodForBranch(
                invoice.tenantId,
                customer.branchId
              );
              if (activeUpi) {
                const reqRes = await ManualUpiService.createOrReusePaymentRequest(
                  invoice.tenantId,
                  'SYSTEM',
                  {
                    invoiceId: invoice._id.toString(),
                    branchId: customer.branchId?.toString(),
                    sendEmail: false,
                    rotateIfActive: true
                  }
                );
                paymentUrl = reqRes.paymentUrl;
              }
            } catch {
              // Ignore payment-link errors (e.g., proof already pending review) so reminder still sends safely
            }

            const paymentLinkHtml = paymentUrl
              ? `<div style="margin:20px 0;"><a href="${paymentUrl}" style="display:inline-block;background:#0284c7;color:#ffffff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;">Pay ₹${balanceInRupees} via UPI</a></div>`
              : '';
            const paymentLinkText = paymentUrl ? `\nPay via UPI: ${paymentUrl}` : '';

            const html = `
              <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
                <h2>Payment Reminder from ${businessName}</h2>
                <p>Hello ${customer.fullName},</p>
                <p>This is a reminder regarding Invoice <strong>${invoice.invoiceNumber}</strong>.</p>
                <p>Outstanding Balance: <strong>₹${balanceInRupees}</strong></p>
                <p>Due Date: <strong>${invoice.dueDate.toDateString()}</strong></p>
                ${paymentLinkHtml}
                <p>Please settle the payment at your earliest convenience.</p>
                <p>Thank you,<br/>${businessName}</p>
              </div>
            `;

            await EmailService.send(
              {
                to: customer.email,
                subject,
                html,
                text: `Payment reminder for Invoice ${invoice.invoiceNumber}. Outstanding balance: INR ${balanceInRupees}. Due date: ${invoice.dueDate.toDateString()}.${paymentLinkText}`
              },
              'customer_payment_reminder'
            );

            claim.status = 'SENT';
            claim.sentAt = new Date();
            await claim.save();
            sentCount++;
          } else {
            claim.status = 'SENT'; // marked sent/acknowledged even if no email
            claim.sentAt = new Date();
            await claim.save();
          }
        } catch (dispatchErr: any) {
          logger.error({ err: dispatchErr, invoiceId: invoice._id }, 'Error dispatching payment reminder email');
          claim.status = 'FAILED';
          claim.error = dispatchErr.message;
          await claim.save();
        }
      }
    } catch (jobErr) {
      logger.error({ err: jobErr }, 'Customer payment reminder job execution failed');
    } finally {
      await DistributedLock.release(lockName, ownerId);
      logger.info({ instanceId, processedCount, sentCount, defaultersMarked }, 'Customer payment reminder job finished');
    }

    return { processedCount, sentCount, defaultersMarked, lockAcquired: true };
  }
}

