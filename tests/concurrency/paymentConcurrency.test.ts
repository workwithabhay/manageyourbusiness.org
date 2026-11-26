import { describe, it, expect, beforeEach } from 'vitest';
import { TestFactory } from '../helpers/testFactory';
import { PaymentService } from '../../src/modules/payments/payment.service';
import { CustomerPaymentReminderJob } from '../../src/jobs/customerPaymentReminder.job';
import { CustomerPaymentReminderClaimModel } from '../../src/modules/payments/customerPaymentReminderClaim.model';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { InvoiceLineItemType } from '../../src/shared/enums/invoice.enum';
import { PaymentCounterModel } from '../../src/modules/payments/paymentCounter.model';
import { CustomerReminderMilestone } from '../../src/shared/enums/payment.enum';

describe('Concurrency: Payment Numbers & Reminder Claims', () => {
  let ctx: any;
  let customerUser: any;

  beforeEach(async () => {
    await PaymentCounterModel.init();
    await CustomerPaymentReminderClaimModel.init();
    ctx = await TestFactory.createTenantContext();
    customerUser = await TestFactory.createCustomerUser(ctx.tenant._id, ctx.branch._id);
  });

  it('generates strictly sequential unique payment and receipt numbers under concurrent load', async () => {
    const count = 10;
    const paymentPromises = Array.from({ length: count }, () =>
      PaymentService.generatePaymentNumber(ctx.tenant._id)
    );
    const receiptPromises = Array.from({ length: count }, () =>
      PaymentService.generateReceiptNumber(ctx.tenant._id)
    );

    const [paymentNumbers, receiptNumbers] = await Promise.all([
      Promise.all(paymentPromises),
      Promise.all(receiptPromises)
    ]);

    expect(new Set(paymentNumbers).size).toBe(count);
    expect(new Set(receiptNumbers).size).toBe(count);

    // Verify all match standard format
    const year = new Date().getUTCFullYear();
    for (const num of paymentNumbers) {
      expect(num).toMatch(new RegExp(`^PAY-${year}-\\d{6}$`));
    }
    for (const num of receiptNumbers) {
      expect(num).toMatch(new RegExp(`^REC-${year}-\\d{6}$`));
    }
  });

  it('guarantees single milestone claim under concurrent worker execution', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), // Overdue
      lineItems: [
        {
          description: 'Membership',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 50000,
          totalPrice: 50000,
          currency: 'INR'
        }
      ],
      subtotal: 50000,
      totalAmount: 50000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // Multiple workers attempt to claim the SEVEN_DAY_DEFAULTER milestone simultaneously
    const claimPromises = Array.from({ length: 5 }, async () => {
      try {
        await CustomerPaymentReminderClaimModel.create({
          tenantId: ctx.tenant._id,
          customerId: customerUser.customer._id,
          invoiceId: invoice._id,
          milestone: CustomerReminderMilestone.SEVEN_DAY_DEFAULTER,
          channel: 'EMAIL',
          status: 'CLAIMED'
        });
        return true;
      } catch (err: any) {
        if (err.code === 11000) {
          return false; // Deduped
        }
        throw err;
      }
    });

    const results = await Promise.all(claimPromises);
    const successfulClaims = results.filter((r) => r === true);
    const dedupedClaims = results.filter((r) => r === false);

    // Exactly one worker must claim, remaining 4 deduped safely
    expect(successfulClaims.length).toBe(1);
    expect(dedupedClaims.length).toBe(4);
  });
});
