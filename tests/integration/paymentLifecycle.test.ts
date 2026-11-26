import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { InvoiceLineItemType, InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import { PaymentMethod, PaymentStatus, PaymentReceiptStatus, MeterReadingStatus } from '../../src/shared/enums/payment.enum';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { MeterReadingModel } from '../../src/modules/electricity/meterReading.model';
import crypto from 'crypto';

const app = createApp();

describe('Integration: Payment & Meter Reading Lifecycle', () => {
  let ctx: any;
  let customerUser: any;

  beforeEach(async () => {
    ctx = await TestFactory.createTenantContext();
    customerUser = await TestFactory.createCustomerUser(ctx.tenant._id, ctx.branch._id);
  });

  it('records manual payment, settles invoice exactly, generates sequential receipt and clears balance', async () => {
    // 1. Create an invoice of ₹500 (50000 paise)
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Personal Training Session',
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

    expect(invoice.outstandingBalance).toBe(50000);
    expect(invoice.status).toBe(InvoiceStatus.ISSUED);

    // 2. Record manual payment of ₹500 in cash
    const res = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 50000,
        currency: 'INR',
        method: PaymentMethod.CASH,
        reference: 'CASH-COLLECTED-RECEPTION',
        allocations: [
          {
            invoiceId: invoice._id.toString(),
            amount: 50000
          }
        ]
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.payment.paymentNumber).toMatch(/^PAY-\d{4}-\d{6}$/);
    expect(res.body.data.payment.status).toBe(PaymentStatus.SUCCESS);
    expect(res.body.data.receipt.receiptNumber).toMatch(/^REC-\d{4}-\d{6}$/);
    expect(res.body.data.receipt.businessSnapshot.name).toBe(ctx.tenant.name);
    expect(res.body.data.receipt.customerSnapshot.customerCode).toBe(customerUser.customer.customerCode);

    // 3. Verify invoice is now PAID and outstanding balance is 0
    const invRes = await request(app)
      .get(`/api/v1/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(invRes.status).toBe(200);
    expect(invRes.body.data.status).toBe(InvoiceStatus.PAID);
    expect(invRes.body.data.paidAmount).toBe(50000);
    expect(invRes.body.data.outstandingBalance).toBe(0);
  });

  it('handles partial payment followed by full settlement across multiple payments', async () => {
    // Invoice for ₹1,000 (100000 paise)
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Quarterly Membership',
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

    // 1. Partial payment of ₹400 (40000 paise)
    const pay1 = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 40000,
        method: PaymentMethod.UPI,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 40000 }]
      });

    expect(pay1.status).toBe(201);

    let checkInv = await request(app)
      .get(`/api/v1/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(checkInv.body.data.status).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect(checkInv.body.data.paidAmount).toBe(40000);
    expect(checkInv.body.data.outstandingBalance).toBe(60000);

    // 2. Final settlement payment of ₹600 (60000 paise)
    const pay2 = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 60000,
        method: PaymentMethod.BANK_TRANSFER,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 60000 }]
      });

    expect(pay2.status).toBe(201);

    checkInv = await request(app)
      .get(`/api/v1/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(checkInv.body.data.status).toBe(InvoiceStatus.PAID);
    expect(checkInv.body.data.paidAmount).toBe(100000);
    expect(checkInv.body.data.outstandingBalance).toBe(0);
  });

  it('auto-allocates payment FIFO when allocations array is omitted', async () => {
    // Create Inv 1 (due in 2 days, ₹300) and Inv 2 (due in 5 days, ₹500)
    const inv1 = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Charge 1',
          type: InvoiceLineItemType.CHARGE,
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

    const inv2 = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Charge 2',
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

    // Pay ₹500 without specifying allocations: should fully pay Inv1 (300) and partially pay Inv2 (200)
    const res = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH
      });

    expect(res.status).toBe(201);

    const check1 = await request(app)
      .get(`/api/v1/invoices/${inv1._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(check1.body.data.status).toBe(InvoiceStatus.PAID);
    expect(check1.body.data.outstandingBalance).toBe(0);

    const check2 = await request(app)
      .get(`/api/v1/invoices/${inv2._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(check2.body.data.status).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect(check2.body.data.paidAmount).toBe(20000);
    expect(check2.body.data.outstandingBalance).toBe(30000);
  });

  it('completes online gateway order creation and signature verification flow', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Online Package',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 45000,
          totalPrice: 45000,
          currency: 'INR'
        }
      ],
      subtotal: 45000,
      totalAmount: 45000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // 1. Create Gateway order
    const orderRes = await request(app)
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 45000,
        provider: 'MOCK',
        allocations: [{ invoiceId: invoice._id.toString(), amount: 45000 }]
      });

    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.order.orderId;
    expect(orderId).toBeDefined();

    // 2. Generate valid mock signature using the standard mock secret
    const mockSecret = 'mock_secret_key_1234567890';
    const paymentId = 'pay_mock_test_123';
    const signature = crypto
      .createHmac('sha256', mockSecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    // 3. Verify gateway payment
    const verifyRes = await request(app)
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        orderId,
        paymentId,
        signature
      });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.payment.status).toBe(PaymentStatus.SUCCESS);
    expect(verifyRes.body.data.receipt.receiptNumber).toMatch(/^REC-\d{4}-\d{6}$/);

    // 4. Verify invoice is PAID
    const invRes = await request(app)
      .get(`/api/v1/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(invRes.body.data.status).toBe(InvoiceStatus.PAID);
    expect(invRes.body.data.outstandingBalance).toBe(0);
  });

  it('processes refund, reverts invoice balance, and cancels receipt on full refund', async () => {
    const invoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Refundable Plan',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 80000,
          totalPrice: 80000,
          currency: 'INR'
        }
      ],
      subtotal: 80000,
      totalAmount: 80000,
      currency: 'INR',
      createdBy: ctx.user._id
    });

    // Record payment
    const payRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 80000,
        method: PaymentMethod.UPI,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 80000 }]
      });

    const paymentId = payRes.body.data.payment._id;

    // Partial refund of ₹300 (30000 paise)
    const refund1 = await request(app)
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        amount: 30000,
        reason: 'Customer requested partial cancellation'
      });

    expect(refund1.status).toBe(200);
    expect(refund1.body.data.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);
    expect(refund1.body.data.refundedAmount).toBe(30000);

    let checkInv = await request(app)
      .get(`/api/v1/invoices/${invoice._id}`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(checkInv.body.data.status).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect(checkInv.body.data.outstandingBalance).toBe(30000);

    // Full remaining refund of ₹500 (50000 paise)
    const refund2 = await request(app)
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        amount: 50000,
        reason: 'Full refund processed'
      });

    expect(refund2.status).toBe(200);
    expect(refund2.body.data.status).toBe(PaymentStatus.REFUNDED);

    // Receipt should now be CANCELLED
    const receiptRes = await request(app)
      .get(`/api/v1/payments/${paymentId}/receipt`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);
    expect(receiptRes.status).toBe(200);
    expect(receiptRes.body.data.status).toBe(PaymentReceiptStatus.CANCELLED);
  });

  it('records electricity meter reading, confirms it, and converts it to an invoice', async () => {
    // 1. Record meter reading: 1200 -> 1350 = 150 units @ ₹8.00 (800 paise/unit) = ₹1200 (120000 paise)
    const recRes = await request(app)
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        meterIdentifier: 'MTR-SUB-01',
        previousReading: 1200,
        currentReading: 1350,
        ratePerUnitPaise: 800,
        notes: 'Monthly sub-meter check'
      });

    expect(recRes.status).toBe(201);
    expect(recRes.body.data.status).toBe(MeterReadingStatus.DRAFT);
    expect(recRes.body.data.consumptionUnits).toBe(150);
    expect(recRes.body.data.totalAmountPaise).toBe(120000);

    const readingId = recRes.body.data._id;

    // 2. Confirm reading
    const confRes = await request(app)
      .post(`/api/v1/meter-readings/${readingId}/confirm`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(confRes.status).toBe(200);
    expect(confRes.body.data.status).toBe(MeterReadingStatus.CONFIRMED);

    // 3. Convert to invoice
    const invRes = await request(app)
      .post(`/api/v1/meter-readings/${readingId}/invoice`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(invRes.status).toBe(201);
    expect(invRes.body.data.reading.status).toBe(MeterReadingStatus.INVOICED);
    expect(invRes.body.data.invoice.totalAmount).toBe(120000);
    expect(invRes.body.data.invoice.outstandingBalance).toBe(120000);
    expect(invRes.body.data.invoice.lineItems[0].unitPrice).toBe(120000);
  });

  it('marks customer as defaulter after 7 days overdue and auto-resolves when invoice is settled', async () => {
    // 1. Create invoice with due date 10 days in the past
    const overdueInvoice = await InvoiceService.createInvoice(ctx.tenant._id, {
      customerId: customerUser.customer._id,
      dueDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Overdue Subscription',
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

    // 2. Trigger reminder background job
    const runRes = await request(app)
      .post('/api/v1/payments/reminders/run')
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(runRes.status).toBe(200);

    // Customer should now be marked as defaulter
    let customer = await CustomerModel.findById(customerUser.customer._id);
    expect(customer?.isDefaulter).toBe(true);
    expect(customer?.defaulterHistory?.length).toBeGreaterThan(0);
    expect(customer?.defaulterHistory?.[0].status).toBe(true);

    // 3. Customer settles the overdue invoice in full
    await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctx.accessToken}`)
      .send({
        customerId: customerUser.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: overdueInvoice._id.toString(), amount: 50000 }]
      });

    // Customer defaulter status should be auto-resolved
    customer = await CustomerModel.findById(customerUser.customer._id);
    expect(customer?.isDefaulter).toBe(false);
    const lastHistory = customer?.defaulterHistory?.[customer.defaulterHistory.length - 1];
    expect(lastHistory?.status).toBe(false);
    expect(lastHistory?.reason).toContain('settled');
  });

  it('retrieves financial analytics metrics correctly', async () => {
    const res = await request(app)
      .get('/api/v1/payments/analytics')
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.totalCollectedPaise).toBeDefined();
    expect(res.body.data.totalRefundedPaise).toBeDefined();
    expect(res.body.data.netCollectedPaise).toBeDefined();
    expect(res.body.data.methodBreakdown).toBeInstanceOf(Array);
    expect(res.body.data.totalOutstandingPaise).toBeDefined();
    expect(res.body.data.defaulterCount).toBeDefined();
  });
});

