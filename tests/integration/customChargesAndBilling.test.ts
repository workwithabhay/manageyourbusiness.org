import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomChargeModel } from '../../src/modules/custom-charges/customCharge.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { CustomChargeStatus, CustomChargeType } from '../../src/shared/enums/customCharge.enum';
import { InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Integration: Custom Charges Assignment & Customer Billing Summary (Feature 7)', () => {
  let ctxA: any;
  let ctxB: any;
  let trainerA: any;
  let accountantA: any;
  let receptionistA: any;
  let customerA: any;
  let lockerCharge: any;

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'Billing Tenant A' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'Billing Tenant B' });
    trainerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.TRAINER);
    accountantA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.ACCOUNTANT);
    receptionistA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);

    customerA = await CustomerModel.create({
      tenantId: ctxA.tenant._id,
      branchId: ctxA.branch._id,
      customerCode: 'CUST-BILL-01',
      firstName: 'Neha',
      lastName: 'Kapoor',
      fullName: 'Neha Kapoor',
      phone: '9822334455',
      normalizedPhone: '9822334455',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    lockerCharge = await CustomChargeModel.create({
      tenantId: ctxA.tenant._id,
      name: 'Locker Rental',
      amount: 50000, // ₹500
      currency: 'INR',
      type: CustomChargeType.ONE_TIME,
      status: CustomChargeStatus.ACTIVE,
      createdBy: ctxA.user._id,
      updatedBy: ctxA.user._id
    });

    await InvoiceModel.syncIndexes();
  });

  it('assigns custom charge template, ignores tampered amount, generates ISSUED invoice, and prevents duplicate retries', async () => {
    const idempotencyKey = `CHG-${Date.now()}`;

    const [res1, res2] = await Promise.all([
      request
        .post('/api/v1/custom-charges/assign')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: customerA._id.toString(),
          chargeId: lockerCharge._id.toString(),
          amount: 100, // Should be ignored because chargeId is provided
          quantity: 2,
          idempotencyKey
        }),
      request
        .post('/api/v1/custom-charges/assign')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: customerA._id.toString(),
          chargeId: lockerCharge._id.toString(),
          quantity: 2,
          idempotencyKey
        })
    ]);

    expect([200, 201]).toContain(res1.status);
    expect([200, 201]).toContain(res2.status);
    expect(res1.body.data.invoice._id).toBe(res2.body.data.invoice._id);
    expect(res1.body.data.invoice.totalAmount).toBe(100000); // 2 * 50000 paise
    expect(res1.body.data.invoice.paidAmount).toBe(0);
    expect(res1.body.data.invoice.outstandingBalance).toBe(100000);
    expect(res1.body.data.invoice.status).toBe(InvoiceStatus.ISSUED);

    const invCount = await InvoiceModel.countDocuments({
      tenantId: ctxA.tenant._id,
      idempotencyKey
    });
    expect(invCount).toBe(1);
  });

  it('assigns ad-hoc one-time charge and updates customer billing summary, excluding voided invoices', async () => {
    const adhocRes = await request
      .post('/api/v1/custom-charges/assign')
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        customName: 'Late Entry Fine',
        amount: 25000, // ₹250
        quantity: 1
      });
    expect(adhocRes.status).toBe(201);
    const adhocInvId = adhocRes.body.data.invoice._id;

    // Summary should be 100000 + 25000 = 125000
    const sumBefore = await request
      .get(`/api/v1/invoices/customer/${customerA._id}/summary`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    expect(sumBefore.status).toBe(200);
    expect(sumBefore.body.data.totalBilled).toBe(125000);
    expect(sumBefore.body.data.outstandingBalance).toBe(125000);
    expect(sumBefore.body.data.invoiceCount).toBe(2);

    // Void the ad-hoc invoice as ACCOUNTANT -> summary should drop back to 100000
    const voidRes = await request
      .post(`/api/v1/invoices/${adhocInvId}/void`)
      .set('Authorization', `Bearer ${accountantA.accessToken}`)
      .send({ reason: 'Waived by management' });
    expect(voidRes.status).toBe(200);

    const sumAfter = await request
      .get(`/api/v1/invoices/customer/${customerA._id}/summary`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    expect(sumAfter.status).toBe(200);
    expect(sumAfter.body.data.totalBilled).toBe(100000);
    expect(sumAfter.body.data.outstandingBalance).toBe(100000);
    expect(sumAfter.body.data.invoiceCount).toBe(1);
  });

  it('enforces RBAC, rejects inactive charge, and enforces tenant isolation', async () => {
    // TRAINER & ACCOUNTANT cannot assign custom charges
    for (const staff of [trainerA, accountantA]) {
      const res = await request
        .post('/api/v1/custom-charges/assign')
        .set('Authorization', `Bearer ${staff.accessToken}`)
        .send({
          customerId: customerA._id.toString(),
          chargeId: lockerCharge._id.toString()
        });
      expect(res.status).toBe(403);
    }

    // Tenant B cannot assign Tenant A charge or read Tenant A customer summary
    const crossAssign = await request
      .post('/api/v1/custom-charges/assign')
      .set('Authorization', `Bearer ${ctxB.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        chargeId: lockerCharge._id.toString()
      });
    expect(crossAssign.status).toBe(404);

    const crossSummary = await request
      .get(`/api/v1/invoices/customer/${customerA._id}/summary`)
      .set('Authorization', `Bearer ${ctxB.accessToken}`);
    expect(crossSummary.status).toBe(404);
    expect(crossSummary.body.error.code).toBe(ErrorCodes.CUSTOMER_NOT_FOUND);

    // Deactivate charge -> assignment rejected with 400
    await request
      .delete(`/api/v1/custom-charges/${lockerCharge._id}`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);

    const inactiveAssign = await request
      .post('/api/v1/custom-charges/assign')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        chargeId: lockerCharge._id.toString()
      });
    expect(inactiveAssign.status).toBe(400);
  });
});

