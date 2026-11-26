import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { InvoiceLineItemType } from '../../src/shared/enums/invoice.enum';
import { PaymentMethod } from '../../src/shared/enums/payment.enum';
import { TenantRole } from '../../src/shared/enums/roles.enum';

const app = createApp();

describe('Security: Payment & Tenant Isolation', () => {
  let tenantA: any;
  let tenantB: any;
  let customerA: any;
  let receptionistA: any;

  beforeEach(async () => {
    tenantA = await TestFactory.createTenantContext({ tenantName: 'Tenant Alpha' });
    tenantB = await TestFactory.createTenantContext({ tenantName: 'Tenant Beta' });

    customerA = await TestFactory.createCustomerUser(tenantA.tenant._id, tenantA.branch._id);
    receptionistA = await TestFactory.createStaffUser(tenantA.tenant._id, TenantRole.RECEPTIONIST);
  });

  it('strictly isolates payments across tenants (Tenant B cannot view or refund Tenant A payments)', async () => {
    // Tenant A creates invoice and records payment
    const invoiceA = await InvoiceService.createInvoice(tenantA.tenant._id, {
      customerId: customerA.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Plan A',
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
      createdBy: tenantA.user._id
    });

    const payRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: invoiceA._id.toString(), amount: 50000 }]
      });

    const paymentIdA = payRes.body.data.payment._id;

    // Tenant B attempts to read Tenant A's payment
    const breachRead = await request(app)
      .get(`/api/v1/payments/${paymentIdA}`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`);
    expect(breachRead.status).toBe(404);

    // Tenant B attempts to read Tenant A's receipt
    const breachReceipt = await request(app)
      .get(`/api/v1/payments/${paymentIdA}/receipt`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`);
    expect(breachReceipt.status).toBe(404);

    // Tenant B attempts to refund Tenant A's payment
    const breachRefund = await request(app)
      .post(`/api/v1/payments/${paymentIdA}/refund`)
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .send({
        amount: 25000,
        reason: 'Cross-tenant refund attempt'
      });
    expect(breachRefund.status).toBe(404);
  });

  it('enforces RBAC: receptionist cannot issue refunds or cancel receipts', async () => {
    const invoiceA = await InvoiceService.createInvoice(tenantA.tenant._id, {
      customerId: customerA.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Plan A',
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
      createdBy: tenantA.user._id
    });

    const payRes = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 30000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: invoiceA._id.toString(), amount: 30000 }]
      });

    const paymentId = payRes.body.data.payment._id;
    const receiptId = payRes.body.data.receipt._id;

    // Receptionist tries refund -> 403 Forbidden
    const refundRes = await request(app)
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({
        amount: 10000,
        reason: 'Unauthorized refund'
      });
    expect(refundRes.status).toBe(403);

    // Receptionist tries cancelling receipt -> 403 Forbidden
    const cancelRes = await request(app)
      .post(`/api/v1/payments/receipts/${receiptId}/cancel`)
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({
        reason: 'Unauthorized cancellation'
      });
    expect(cancelRes.status).toBe(403);
  });

  it('rejects tampered or forged webhook signature', async () => {
    const forgedWebhook = await request(app)
      .post('/api/v1/payments/webhook')
      .set('x-razorpay-signature', 'forged_deadbeef_signature')
      .send({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_attacker',
              amount: 999999
            }
          }
        }
      });

    expect(forgedWebhook.status).toBe(400);
  });

  it('detects idempotency conflict when same key is reused with different parameters', async () => {
    const key = `idem_${Date.now()}`;

    // First payment with key
    const res1 = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 20000,
        method: PaymentMethod.CASH,
        idempotencyKey: key
      });
    expect(res1.status).toBe(201);

    // Duplicate call with same parameters -> returns existing payment (idempotent replay)
    const res2 = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 20000,
        method: PaymentMethod.CASH,
        idempotencyKey: key
      });
    expect(res2.status).toBe(201);
    expect(res2.body.data.payment._id).toBe(res1.body.data.payment._id);

    // Reusing key with different amount -> 409 Conflict
    const res3 = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 50000,
        method: PaymentMethod.CASH,
        idempotencyKey: key
      });
    expect(res3.status).toBe(409);
  });

  it('rejects allocation when amount exceeds invoice balance', async () => {
    const invoice = await InvoiceService.createInvoice(tenantA.tenant._id, {
      customerId: customerA.customer._id,
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      lineItems: [
        {
          description: 'Basic Service',
          type: InvoiceLineItemType.CHARGE,
          quantity: 1,
          unitPrice: 15000,
          totalPrice: 15000,
          currency: 'INR'
        }
      ],
      subtotal: 15000,
      totalAmount: 15000,
      currency: 'INR',
      createdBy: tenantA.user._id
    });

    const res = await request(app)
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        customerId: customerA.customer._id.toString(),
        totalAmount: 25000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: invoice._id.toString(), amount: 25000 }]
      });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PAYMENT_ALLOCATION_EXCEEDS_INVOICE');
  });
});
