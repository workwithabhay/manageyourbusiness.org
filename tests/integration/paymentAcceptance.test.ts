import crypto from 'crypto';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { PaymentModel } from '../../src/modules/payments/payment.model';
import { PaymentService } from '../../src/modules/payments/payment.service';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import {
  PaymentGatewayProviderName,
  PaymentMethod,
  PaymentStatus
} from '../../src/shared/enums/payment.enum';
import { InvoiceLineItemType, InvoiceStatus } from '../../src/shared/enums/invoice.enum';

const app = createApp();
const request = supertest(app);

describe('Acceptance: Feature 8 Payments, Webhooks, Partial Settlement, Receipts, Refunds, RBAC & Isolation', () => {
  let ctxA: any;
  let ctxB: any;
  let trainerA: any;
  let receptionistA: any;
  let accountantA: any;
  let customerA: any;

  async function createInvoice(amountPaise: number, suffix: string) {
    return InvoiceModel.create({
      tenantId: ctxA.tenant._id,
      invoiceNumber: `INV-2026-ACC-${suffix}`,
      customerId: customerA._id,
      issueDate: new Date(),
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      businessSnapshot: { name: ctxA.tenant.name, category: ctxA.tenant.category },
      customerSnapshot: {
        customerCode: customerA.customerCode,
        fullName: customerA.fullName,
        phone: customerA.phone
      },
      lineItems: [
        {
          description: 'Feature 8 Audit Item',
          type: InvoiceLineItemType.CUSTOM_CHARGE,
          quantity: 1,
          unitPrice: amountPaise,
          totalPrice: amountPaise,
          currency: 'INR'
        }
      ],
      subtotal: amountPaise,
      totalAmount: amountPaise,
      paidAmount: 0,
      outstandingBalance: amountPaise,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: ctxA.user._id,
      updatedBy: ctxA.user._id
    });
  }

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'PayAudit A' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'PayAudit B' });
    trainerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.TRAINER);
    receptionistA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);
    accountantA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.ACCOUNTANT);

    customerA = await CustomerModel.create({
      tenantId: ctxA.tenant._id,
      branchId: ctxA.branch._id,
      customerCode: 'CUST-PAY-AUD-01',
      firstName: 'Aarav',
      lastName: 'Sen',
      fullName: 'Aarav Sen',
      phone: '9833445566',
      normalizedPhone: '9833445566',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    await PaymentModel.syncIndexes();
    await InvoiceModel.syncIndexes();
  });

  it('settles ₹1,000 invoice across ₹400 + ₹300 + ₹300 partial payments and rejects overpayment/zero/negative', async () => {
    const inv = await createInvoice(100000, '001'); // ₹1,000

    // Zero & negative rejected
    const zeroRes = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 0,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 0 }]
      });
    expect(zeroRes.status).toBe(400);

    const negRes = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: -100,
        method: PaymentMethod.CASH
      });
    expect(negRes.status).toBe(400);

    // Overpayment rejected
    const overRes = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 110000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 110000 }]
      });
    expect(overRes.status).toBe(400);

    // 1st payment: ₹400 (CASH) -> outstanding ₹600
    const p1 = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 40000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 40000 }]
      });
    expect(p1.status).toBe(201);
    let invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.paidAmount).toBe(40000);
    expect(invDoc!.outstandingBalance).toBe(60000);
    expect(invDoc!.status).toBe(InvoiceStatus.PARTIALLY_PAID);

    // 2nd payment: ₹300 (UPI) -> outstanding ₹300
    const p2 = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 30000,
        method: PaymentMethod.UPI,
        reference: 'UPI-12345',
        allocations: [{ invoiceId: inv._id.toString(), amount: 30000 }]
      });
    expect(p2.status).toBe(201);
    invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.paidAmount).toBe(70000);
    expect(invDoc!.outstandingBalance).toBe(30000);

    // 3rd payment: ₹300 (CARD) -> outstanding ₹0, PAID
    const p3 = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 30000,
        method: PaymentMethod.CARD,
        allocations: [{ invoiceId: inv._id.toString(), amount: 30000 }]
      });
    expect(p3.status).toBe(201);
    invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.paidAmount).toBe(100000);
    expect(invDoc!.outstandingBalance).toBe(0);
    expect(invDoc!.status).toBe(InvoiceStatus.PAID);
  });

  it('handles gateway order, invalid signature, concurrent webhooks, and verify/webhook race without double-crediting', async () => {
    const inv = await createInvoice(50000, '002'); // ₹500

    // Create MOCK gateway order -> PENDING, invoice still 50000 outstanding
    const orderRes = await request
      .post('/api/v1/payments/order')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 50000,
        provider: PaymentGatewayProviderName.MOCK,
        allocations: [{ invoiceId: inv._id.toString(), amount: 50000 }]
      });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.payment.status).toBe(PaymentStatus.PENDING);
    const orderId = orderRes.body.data.order.orderId;

    let invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.outstandingBalance).toBe(50000);

    // Invalid signature -> 400 and payment marked FAILED, invoice still 50000 outstanding
    const badVerify = await request
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        orderId,
        paymentId: 'pay_mock_bad',
        signature: 'invalid_sig'
      });
    expect(badVerify.status).toBe(400);
    invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.outstandingBalance).toBe(50000);

    // Concurrent webhook deliveries with valid MOCK HMAC signature
    const webhookBody = {
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_mock_wh_1',
            order_id: orderId,
            amount: 50000,
            currency: 'INR'
          }
        }
      }
    };
    const rawBuf = Buffer.from(JSON.stringify(webhookBody), 'utf8');
    const mockSecret = 'mock_secret_key_1234567890';
    const sig = crypto.createHmac('sha256', mockSecret).update(rawBuf).digest('hex');

    const [wh1, wh2] = await Promise.all([
      PaymentService.processWebhook(rawBuf, sig, PaymentGatewayProviderName.MOCK),
      PaymentService.processWebhook(rawBuf, sig, PaymentGatewayProviderName.MOCK)
    ]);
    expect(['settled_success', 'already_processed', 'already_settled']).toContain(wh1.status);
    expect(['settled_success', 'already_processed', 'already_settled']).toContain(wh2.status);

    // Subsequent browser verify must be idempotent and NOT double-credit
    const validSig = crypto
      .createHmac('sha256', mockSecret)
      .update(`${orderId}|pay_mock_wh_1`)
      .digest('hex');
    const postWhVerify = await request
      .post('/api/v1/payments/verify')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        orderId,
        paymentId: 'pay_mock_wh_1',
        signature: validSig
      });
    expect(postWhVerify.status).toBe(200);

    invDoc = await InvoiceModel.findById(inv._id);
    expect(invDoc!.paidAmount).toBe(50000);
    expect(invDoc!.outstandingBalance).toBe(0);
    expect(invDoc!.status).toBe(InvoiceStatus.PAID);
  });

  it('enforces RBAC and cross-tenant isolation across payments, receipts, and refunds', async () => {
    const inv = await createInvoice(40000, '003');

    // TRAINER cannot record payment or view payments
    const trainerPay = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 40000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 40000 }]
      });
    expect(trainerPay.status).toBe(403);

    const trainerList = await request
      .get('/api/v1/payments')
      .set('Authorization', `Bearer ${trainerA.accessToken}`);
    expect(trainerList.status).toBe(403);

    // RECEPTIONIST can record payment & view receipt, cannot refund
    const recPay = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 40000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 40000 }]
      });
    expect(recPay.status).toBe(201);
    const paymentId = recPay.body.data.payment._id;

    const recRefund = await request
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({ amount: 10000, reason: 'Unauthorized refund' });
    expect(recRefund.status).toBe(403);

    // ACCOUNTANT can refund
    const accRefund = await request
      .post(`/api/v1/payments/${paymentId}/refund`)
      .set('Authorization', `Bearer ${accountantA.accessToken}`)
      .send({ amount: 10000, reason: 'Partial adjustment' });
    expect(accRefund.status).toBe(200);
    expect(accRefund.body.data.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);

    // Tenant B denied access to Tenant A payment, receipt, and invoice payment
    expect(
      (
        await request
          .get(`/api/v1/payments/${paymentId}`)
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
      ).status
    ).toBe(404);

    expect(
      (
        await request
          .get(`/api/v1/payments/${paymentId}/receipt`)
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
      ).status
    ).toBe(404);

    expect(
      (
        await request
          .post('/api/v1/payments/manual')
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
          .send({
            customerId: customerA._id.toString(),
            totalAmount: 10000,
            method: PaymentMethod.CASH
          })
      ).status
    ).toBe(404);
  });
});
