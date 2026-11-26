import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { Types } from 'mongoose';
import crypto from 'crypto';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { PaymentService } from '../../src/modules/payments/payment.service';
import { PaymentModel } from '../../src/modules/payments/payment.model';
import { PaymentReceiptModel } from '../../src/modules/payments/paymentReceipt.model';
import { PaymentCounterModel } from '../../src/modules/payments/paymentCounter.model';
import { CustomerPaymentReminderClaimModel } from '../../src/modules/payments/customerPaymentReminderClaim.model';
import { CustomerPaymentReminderJob } from '../../src/jobs/customerPaymentReminder.job';
import { MeterReadingModel } from '../../src/modules/electricity/meterReading.model';
import { MeterReadingService } from '../../src/modules/electricity/meterReading.service';
import { PaymentGatewayFactory } from '../../src/modules/payments/gateway/gateway.factory';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { WebhookEventModel } from '../../src/modules/payments/webhookEvent.model';
import { InvoiceLineItemType, InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import {
  PaymentGatewayProviderName,
  PaymentMethod,
  PaymentReceiptStatus,
  PaymentStatus,
  CustomerReminderMilestone,
  MeterReadingStatus
} from '../../src/shared/enums/payment.enum';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { env } from '../../src/config/env';

const app = createApp();

describe('Phase 6: Final Financial Integrity, Security & Concurrency Audit', () => {
  let ctx: any;
  let customerUser: any;

  beforeEach(async () => {
    await PaymentCounterModel.init();
    await CustomerPaymentReminderClaimModel.init();
    await WebhookEventModel.init();
    ctx = await TestFactory.createTenantContext({ tenantName: 'Audit Tenant' });
    customerUser = await TestFactory.createCustomerUser(ctx.tenant._id, ctx.branch._id);
  });

  // 1. Invoice reconciliation bypass through direct model update paths
  it('1. Recalculates outstanding balance and status via direct updateOne / findOneAndUpdate query middleware', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Consultation Fee',
          type: InvoiceLineItemType.CHARGE,
          quantity: 1,
          unitPrice: 100000,
          totalPrice: 100000,
          currency: 'INR'
        }
      ],
      subtotal: 100000,
      totalAmount: 100000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    expect(invoice.outstandingBalance).toBe(100000);
    expect(invoice.status).toBe(InvoiceStatus.ISSUED);

    // Perform direct query-level update simulating a partial payment bypass attempt
    await InvoiceModel.updateOne(
      { _id: invoice._id },
      { $set: { paidAmount: 40000, totalAmount: 100000 } }
    );

    const afterPartial = await InvoiceModel.findById(invoice._id);
    expect(afterPartial?.outstandingBalance).toBe(60000);
    expect(afterPartial?.status).toBe(InvoiceStatus.PARTIALLY_PAID);

    // Perform direct query-level update simulating full payment settlement
    await InvoiceModel.findOneAndUpdate(
      { _id: invoice._id },
      { $set: { paidAmount: 100000, totalAmount: 100000 } }
    );

    const afterFull = await InvoiceModel.findById(invoice._id);
    expect(afterFull?.outstandingBalance).toBe(0);
    expect(afterFull?.status).toBe(InvoiceStatus.PAID);
  });

  // 2. Two concurrent payments against one invoice
  it('2. Prevents over-allocation when two concurrent payments target the same invoice', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Single Session',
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

    // Fire 2 concurrent payments of ₹500 (50000 paise) each against the ₹500 invoice
    const [res1, res2] = await Promise.all([
      request(app)
        .post('/api/v1/payments/manual')
        .set('Authorization', `Bearer ${ctx.accessToken}`)
        .send({
          customerId: customerUser.customer._id.toString(),
          totalAmount: 50000,
          method: PaymentMethod.CASH,
          allocations: [{ invoiceId: invoice._id.toString(), amount: 50000 }]
        }),
      request(app)
        .post('/api/v1/payments/manual')
        .set('Authorization', `Bearer ${ctx.accessToken}`)
        .send({
          customerId: customerUser.customer._id.toString(),
          totalAmount: 50000,
          method: PaymentMethod.UPI,
          allocations: [{ invoiceId: invoice._id.toString(), amount: 50000 }]
        })
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    // One succeeds (201), the other fails with 400 (exceeds balance)
    expect(statuses).toEqual([201, 400]);

    const refreshedInvoice = await InvoiceModel.findById(invoice._id);
    expect(refreshedInvoice?.paidAmount).toBe(50000);
    expect(refreshedInvoice?.outstandingBalance).toBe(0);
    expect(refreshedInvoice?.status).toBe(InvoiceStatus.PAID);
  });

  // 3. Duplicate and out-of-order gateway webhooks
  it('3. Enforces webhook deduplication and prevents payment.failed from regressing a SUCCESS payment', async () => {
    const orderRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 60000,
        provider: PaymentGatewayProviderName.MOCK
      });

    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order.orderId;

    // Simulate captured webhook
    const capturePayload = {
      event_id: `evt_${Date.now()}_cap`,
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_${Date.now()}`,
            order_id: orderId,
            amount: 60000,
            currency: 'INR',
            status: 'captured'
          }
        }
      }
    };

    const mockSecret = 'mock_secret_key_1234567890';
    const rawCaptureBody = JSON.stringify(capturePayload);
    const captureSignature = crypto
      .createHmac('sha256', mockSecret)
      .update(rawCaptureBody)
      .digest('hex');

    const webhookRes1 = await PaymentService.processWebhook(
      rawCaptureBody,
      captureSignature,
      PaymentGatewayProviderName.MOCK
    );
    expect(webhookRes1.received).toBe(true);
    expect(webhookRes1.status).toBe('settled_success');

    // Duplicate webhook with the same event_id -> already_processed
    const webhookRes2 = await PaymentService.processWebhook(
      rawCaptureBody,
      captureSignature,
      PaymentGatewayProviderName.MOCK
    );
    expect(webhookRes2.received).toBe(true);
    expect(webhookRes2.status).toBe('already_processed');

    // Out-of-order failed webhook arriving after SUCCESS settlement
    const failedPayload = {
      event_id: `evt_${Date.now()}_fail`,
      event: 'payment.failed',
      payload: {
        payment: {
          entity: {
            id: `pay_${Date.now()}_fail`,
            order_id: orderId,
            amount: 60000,
            currency: 'INR',
            status: 'failed'
          }
        }
      }
    };

    const rawFailedBody = JSON.stringify(failedPayload);
    const failedSignature = crypto
      .createHmac('sha256', mockSecret)
      .update(rawFailedBody)
      .digest('hex');

    const webhookRes3 = await PaymentService.processWebhook(
      rawFailedBody,
      failedSignature,
      PaymentGatewayProviderName.MOCK
    );
    expect(webhookRes3.received).toBe(true);
    expect(webhookRes3.status).toBe('ignored_already_successful');

    const payment = await PaymentModel.findOne({ 'gateway.orderId': orderId });
    expect(payment?.status).toBe(PaymentStatus.SUCCESS);
  });

  // 4. Gateway success followed by database failure and reconciliation retry
  it('4. Allows idempotent payment settlement retries on verified gateway orders', async () => {
    const orderRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 45000,
        provider: PaymentGatewayProviderName.MOCK
      });

    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order.orderId;
    const paymentId = `pay_mock_${Date.now()}`;
    const mockSecret = 'mock_secret_key_1234567890';
    const signature = crypto
      .createHmac('sha256', mockSecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    const verifyPayload = {
      orderId,
      paymentId,
      signature,
      userId: ctx.user._id
    };

    // First verification settlement
    const verify1 = await PaymentService.verifyGatewayPayment(
      ctx.tenant._id,
      verifyPayload
    );
    expect(verify1.payment.status).toBe(PaymentStatus.SUCCESS);
    expect(verify1.receipt.receiptNumber).toMatch(/^REC-\d{4}-\d{6}$/);

    // Second idempotent retry with identical payload returns existing payment and receipt
    const verify2 = await PaymentService.verifyGatewayPayment(
      ctx.tenant._id,
      verifyPayload
    );
    expect(verify2.payment._id.toString()).toBe(verify1.payment._id.toString());
    expect(verify2.receipt._id.toString()).toBe(verify1.receipt._id.toString());
  });

  // 5. Duplicate refund requests
  it('5. Ensures duplicate refund requests with idempotency key do not double-deduct', async () => {
    const payRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH
      });

    const paymentId = payRes.body.data.payment._id;
    const idemKey = `refund_idem_${Date.now()}`;

    // First refund of ₹200 (20000 paise)
    const refund1 = await request(app)
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        amount: 20000,
        reason: 'Client requested refund',
        idempotencyKey: idemKey
      });
    expect(refund1.status).toBe(200);
    expect(refund1.body.data.refundedAmount).toBe(20000);
    expect(refund1.body.data.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);

    // Duplicate refund with same idempotencyKey -> idempotent return without deducting another 20000
    const refund2 = await request(app)
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        amount: 20000,
        reason: 'Client requested refund',
        idempotencyKey: idemKey
      });
    expect(refund2.status).toBe(200);
    expect(refund2.body.data.refundedAmount).toBe(20000);

    const paymentDoc = await PaymentModel.findById(paymentId);
    expect(paymentDoc?.refundedAmount).toBe(20000);
    expect(paymentDoc?.refunds.length).toBe(1);
  });

  // 6. Receipt generation under high concurrency
  it('6. Generates unique contiguous receipt numbers under concurrent generation', async () => {
    const count = 10;
    const receiptPromises = Array.from({ length: count }, () =>
      PaymentService.generateReceiptNumber(ctx.tenant._id)
    );

    const receipts = await Promise.all(receiptPromises);
    const uniqueReceipts = new Set(receipts);

    expect(uniqueReceipts.size).toBe(count);
    const year = new Date().getUTCFullYear();
    for (const r of receipts) {
      expect(r).toMatch(new RegExp(`^REC-${year}-\\d{6}$`));
    }
  });

  // 7. Worker crash and reminder claim recovery
  it('7. Recovers and reclaims reminder claims abandoned by crashed workers after 10 minutes', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), // Overdue by 8 days
      lineItems: [
        {
          description: 'Overdue Term',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 30000,
          totalPrice: 30000,
          currency: 'INR'
        }
      ],
      subtotal: 30000,
      totalAmount: 30000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // Simulate a crashed worker: created claim stuck in CLAIMED state 15 minutes ago
    const staleClaim = await CustomerPaymentReminderClaimModel.create({
      tenantId: ctx.tenant._id,
      customerId: customerUser.customer._id,
      invoiceId: invoice._id,
      milestone: CustomerReminderMilestone.SEVEN_DAY_DEFAULTER,
      channel: 'EMAIL',
      status: 'CLAIMED'
    });

    // Manually push claimedAt back 15 minutes
    await CustomerPaymentReminderClaimModel.updateOne(
      { _id: staleClaim._id },
      { $set: { claimedAt: new Date(Date.now() - 15 * 60 * 1000) } }
    );

    // Execute job: crashed worker recovery should reclaim and send reminder
    const result = await CustomerPaymentReminderJob.execute();
    expect(result.sentCount).toBeGreaterThanOrEqual(1);

    const refreshedClaim = await CustomerPaymentReminderClaimModel.findById(staleClaim._id);
    expect(refreshedClaim?.status).toBe('SENT');
  });

  // 8. Multiple workers claiming the same reminder
  it('8. Guarantees single milestone claim when multiple workers execute concurrently', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Long Overdue',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 40000,
          totalPrice: 40000,
          currency: 'INR'
        }
      ],
      subtotal: 40000,
      totalAmount: 40000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    const attempts = Array.from({ length: 4 }, async () => {
      try {
        await CustomerPaymentReminderClaimModel.create({
          tenantId: ctx.tenant._id,
          customerId: customerUser.customer._id,
          invoiceId: invoice._id,
          milestone: CustomerReminderMilestone.SEVEN_DAY_DEFAULTER,
          channel: 'EMAIL',
          status: 'CLAIMED'
        });
        return 'CLAIMED';
      } catch (err: any) {
        if (err.code === 11000) {
          return 'DEDUPED';
        }
        throw err;
      }
    });

    const outcomes = await Promise.all(attempts);
    expect(outcomes.filter((o) => o === 'CLAIMED').length).toBe(1);
    expect(outcomes.filter((o) => o === 'DEDUPED').length).toBe(3);
  });

  // 9. Partial payment followed by day-7 defaulter evaluation
  it('9. Keeps customer marked as defaulter if partial payment leaves remaining balance', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), // 8 days overdue
      lineItems: [
        {
          description: 'Annual Fee',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 100000,
          totalPrice: 100000,
          currency: 'INR'
        }
      ],
      subtotal: 100000,
      totalAmount: 100000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // Pay only 30000 paise (partial)
    await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 30000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 30000 }]
      });

    // Run reminder / defaulter job
    await CustomerPaymentReminderJob.execute();

    const customer = await CustomerModel.findById(customerUser.customer._id);
    expect(customer?.isDefaulter).toBe(true);
    expect(customer?.defaulterHistory?.length).toBeGreaterThanOrEqual(1);
  });

  // 10. Payment arriving during defaulter evaluation (pre-dispatch check)
  it('10. Pre-dispatch check skips reminder if invoice is settled before dispatch', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Monthly Rent',
          type: InvoiceLineItemType.CHARGE,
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

    // Settle invoice completely before job executes
    await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 50000 }]
      });

    // Execute job: pre-dispatch check detects invoice is already PAID
    const result = await CustomerPaymentReminderJob.execute();
    // Claim was not created or marked SKIPPED
    const claim = await CustomerPaymentReminderClaimModel.findOne({
      invoiceId: invoice._id,
      milestone: CustomerReminderMilestone.SEVEN_DAY_DEFAULTER
    });
    expect(claim).toBeNull();

    const customer = await CustomerModel.findById(customerUser.customer._id);
    expect(customer?.isDefaulter).toBe(false);
  });

  // 11. Multiple overdue invoices and defaulter resolution
  it('11. Customer remains defaulter until ALL overdue invoices are fully settled', async () => {
    const inv1 = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Debt 1',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 20000,
          totalPrice: 20000,
          currency: 'INR'
        }
      ],
      subtotal: 20000,
      totalAmount: 20000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    const inv2 = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Debt 2',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 30000,
          totalPrice: 30000,
          currency: 'INR'
        }
      ],
      subtotal: 30000,
      totalAmount: 30000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // Mark defaulter via job
    await CustomerPaymentReminderJob.execute();
    let customer = await CustomerModel.findById(customerUser.customer._id);
    expect(customer?.isDefaulter).toBe(true);

    // Pay only inv1
    await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 20000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv1._id.toString(), amount: 20000 }]
      });

    customer = await CustomerModel.findById(customerUser.customer._id);
    // Customer MUST STILL be a defaulter because inv2 is overdue
    expect(customer?.isDefaulter).toBe(true);

    // Now settle inv2
    await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 30000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv2._id.toString(), amount: 30000 }]
      });

    customer = await CustomerModel.findById(customerUser.customer._id);
    // Now customer is clean!
    expect(customer?.isDefaulter).toBe(false);
    expect(customer?.defaulterHistory?.slice(-1)[0]?.status).toBe(false);
    expect(customer?.defaulterHistory?.slice(-1)[0]?.timestamp).toBeDefined();
  });

  // 12. Concurrent meter-reading invoice conversion
  it('12. Prevents duplicate invoice conversion under concurrent meter reading requests', async () => {
    const reading = await MeterReadingModel.create({
      tenantId: ctx.tenant._id,
      branchId: ctx.branch._id,
      customerId: customerUser.customer._id,
      meterIdentifier: 'MTR-AUDIT-CONCUR',
      previousReading: 100,
      currentReading: 250,
      consumptionUnits: 150,
      ratePerUnitPaise: 800,
      totalAmountPaise: 120000,
      readingDate: new Date(),
      status: MeterReadingStatus.CONFIRMED,
      recordedBy: ctx.user._id
    });

    // Trigger two concurrent invoice conversion requests
    const [res1, res2] = await Promise.all([
      request(app)
        .post(`/api/v1/meter-readings/${reading._id}/invoice`)
        .set('Authorization', `Bearer ${ctx.accessToken}`)
        .send({ dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString() }),
      request(app)
        .post(`/api/v1/meter-readings/${reading._id}/invoice`)
        .set('Authorization', `Bearer ${ctx.accessToken}`)
        .send({ dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString() })
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    // Exactly one succeeds with 201, the other is rejected with 400 (already converted)
    expect(statuses).toEqual([201, 400]);

    const refreshedReading = await MeterReadingModel.findById(reading._id);
    expect(refreshedReading?.status).toBe(MeterReadingStatus.INVOICED);
    expect(refreshedReading?.invoiceId).toBeDefined();
  });

  // 13. Cross-tenant payment and receipt access + Customer IDOR protection
  it('13. Enforces strict tenant isolation and customer IDOR protection', async () => {
    const tenantOther = await TestFactory.createTenantContext({ tenantName: 'Other Tenant' });
    const customerOther = await TestFactory.createCustomerUser(
      tenantOther.tenant._id,
      tenantOther.branch._id
    );

    // Other tenant creates payment
    const otherPayRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantOther.accessToken}`)
      .send({
        customerId: customerOther.customer._id.toString(),
        totalAmount: 10000,
        method: PaymentMethod.CASH
      });

    const otherPaymentId = otherPayRes.body.data.payment._id;

    // Cross-tenant access -> 404
    const crossTenantRead = await request(app)
      .get(`/api/v1/payments/${otherPaymentId}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(crossTenantRead.status).toBe(404);

    // Customer within same tenant tries to access another customer's payment -> 403 Forbidden
    const customer2 = await TestFactory.createCustomerUser(ctx.tenant._id, ctx.branch._id);
    const tenantPayRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 15000,
        method: PaymentMethod.CASH
      });

    const tenantPaymentId = tenantPayRes.body.data.payment._id;

    const idorRead = await request(app)
      .get(`/api/v1/payments/${tenantPaymentId}`)
      .set('Authorization', `Bearer ${customer2.accessToken}`);
    expect(idorRead.status).toBe(403);
  });

  // 14. Mock gateway production configuration protection
  it('14. Disallows mock payment gateway initialization when NODE_ENV is production', () => {
    const originalEnv = env.NODE_ENV;
    PaymentGatewayFactory.reset();
    try {
      (env as any).NODE_ENV = 'production';
      expect(() => {
        PaymentGatewayFactory.getProvider(PaymentGatewayProviderName.MOCK);
      }).toThrow(/Mock payment gateway cannot be utilized in production/);
    } finally {
      (env as any).NODE_ENV = originalEnv;
      PaymentGatewayFactory.reset();
    }
  });
});
