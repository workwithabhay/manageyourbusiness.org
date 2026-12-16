import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { ElectricityMeterModel, MeterStatus, MeterType } from '../../src/modules/electricity/meter.model';
import { MeterReadingModel } from '../../src/modules/electricity/meterReading.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { MeterReadingStatus, PaymentMethod } from '../../src/shared/enums/payment.enum';
import { InvoiceStatus } from '../../src/shared/enums/invoice.enum';

const app = createApp();
const request = supertest(app);

describe('Acceptance: Feature 9 Electricity Meters, Readings, Corrections, Analytics, RBAC & Isolation', () => {
  let ctxA: any;
  let ctxB: any;
  let trainerA: any;
  let receptionistA: any;
  let accountantA: any;
  let customerA1: any;
  let customerA2: any;

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'ElecAudit A' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'ElecAudit B' });
    trainerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.TRAINER);
    receptionistA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);
    accountantA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.ACCOUNTANT);

    customerA1 = await CustomerModel.create({
      tenantId: ctxA.tenant._id,
      branchId: ctxA.branch._id,
      customerCode: 'CUST-ELEC-01',
      firstName: 'Meera',
      lastName: 'Nair',
      fullName: 'Meera Nair',
      phone: '9855667788',
      normalizedPhone: '9855667788',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    customerA2 = await CustomerModel.create({
      tenantId: ctxA.tenant._id,
      branchId: ctxA.branch._id,
      customerCode: 'CUST-ELEC-02',
      firstName: 'Suresh',
      lastName: 'Raina',
      fullName: 'Suresh Raina',
      phone: '9855667799',
      normalizedPhone: '9855667799',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    await ElectricityMeterModel.syncIndexes();
    await MeterReadingModel.syncIndexes();
    await InvoiceModel.syncIndexes();
  });

  it('registers meter, enforces validation/duplicates/reassignment, calculates consumption & fixed charge, and prevents concurrent duplicate invoices', async () => {
    // 1. Register meter
    const regRes = await request
      .post('/api/v1/meters')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA1._id.toString(),
        meterIdentifier: 'MTR-ROOM-101',
        meterType: MeterType.SUB_METER,
        unitLabel: 'Room 101',
        initialReading: 100,
        ratePerUnitPaise: 1000, // ₹10/unit
        fixedChargePaise: 5000 // ₹50 fixed
      });
    expect(regRes.status).toBe(201);
    const meterId = regRes.body.data._id;

    // Duplicate meter identifier rejected (409)
    const dupRes = await request
      .post('/api/v1/meters')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA1._id.toString(),
        meterIdentifier: 'MTR-ROOM-101',
        ratePerUnitPaise: 1000
      });
    expect(dupRes.status).toBe(409);

    // Lower reading rejected (400)
    const lowRes = await request
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        meterId,
        currentReading: 90
      });
    expect(lowRes.status).toBe(400);

    // Record valid reading: 100 -> 150 = 50 units * ₹10 + ₹50 = ₹550 (55000 paise)
    const recRes = await request
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        meterId,
        currentReading: 150,
        readingDate: '2026-08-01T10:00:00.000Z'
      });
    expect(recRes.status).toBe(201);
    expect(recRes.body.data.consumptionUnits).toBe(50);
    expect(recRes.body.data.totalAmountPaise).toBe(55000);
    const readingId = recRes.body.data._id;

    // Duplicate reading on same meter & same date rejected (409)
    const dupReadRes = await request
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        meterId,
        currentReading: 160,
        readingDate: '2026-08-01T15:00:00.000Z'
      });
    expect(dupReadRes.status).toBe(409);

    // Reassigning meter to another customer after readings exist is blocked (400)
    const reassignRes = await request
      .put(`/api/v1/meters/${meterId}`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ customerId: customerA2._id.toString() });
    expect(reassignRes.status).toBe(400);

    // Confirm reading
    const confRes = await request
      .post(`/api/v1/meter-readings/${readingId}/confirm`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    expect(confRes.status).toBe(200);
    expect(confRes.body.data.status).toBe(MeterReadingStatus.CONFIRMED);

    // Concurrent invoice generation -> only 1 invoice created
    const [inv1, inv2] = await Promise.all([
      request
        .post(`/api/v1/meter-readings/${readingId}/invoice`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`),
      request
        .post(`/api/v1/meter-readings/${readingId}/invoice`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
    ]);
    expect([inv1.status, inv2.status].sort()).toEqual([201, 400]);

    const successInv = inv1.status === 201 ? inv1.body.data.invoice : inv2.body.data.invoice;
    expect(successInv.totalAmount).toBe(55000);

    // Updating meter tariff later preserves historical reading/invoice amount
    await request
      .put(`/api/v1/meters/${meterId}`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ ratePerUnitPaise: 1500 });

    const invAfter = await InvoiceModel.findById(successInv._id);
    expect(invAfter!.totalAmount).toBe(55000);
  });

  it('audits reading corrections, voids unpaid invoice, and protects paid invoices from silent overwrite', async () => {
    const meterRes = await request
      .post('/api/v1/meters')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA2._id.toString(),
        meterIdentifier: 'MTR-ROOM-102',
        initialReading: 200,
        ratePerUnitPaise: 1000
      });
    const meterId = meterRes.body.data._id;

    const recRes = await request
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ meterId, currentReading: 250 });
    const readingId = recRes.body.data._id;

    await request
      .post(`/api/v1/meter-readings/${readingId}/confirm`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    const invRes = await request
      .post(`/api/v1/meter-readings/${readingId}/invoice`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    const firstInvoiceId = invRes.body.data.invoice._id;

    // Correct reading while invoice is unpaid -> voids old invoice, records audit trail, resets to CONFIRMED
    const corrRes = await request
      .patch(`/api/v1/meter-readings/${readingId}/correct`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ currentReading: 240, reason: 'Photo verification correction' });
    expect(corrRes.status).toBe(200);
    expect(corrRes.body.data.consumptionUnits).toBe(40);
    expect(corrRes.body.data.totalAmountPaise).toBe(40000);
    expect(corrRes.body.data.status).toBe(MeterReadingStatus.CONFIRMED);
    expect(corrRes.body.data.correctionHistory).toHaveLength(1);

    const oldInv = await InvoiceModel.findById(firstInvoiceId);
    expect(oldInv!.status).toBe(InvoiceStatus.VOID);

    // Regenerate invoice (40000 paise) and pay it -> subsequent correction must be rejected (400)
    const inv2Res = await request
      .post(`/api/v1/meter-readings/${readingId}/invoice`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    const paidInvId = inv2Res.body.data.invoice._id;

    await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA2._id.toString(),
        totalAmount: 40000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: paidInvId, amount: 40000 }]
      });

    const blockedCorr = await request
      .patch(`/api/v1/meter-readings/${readingId}/correct`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ currentReading: 230, reason: 'Attempt on paid invoice' });
    expect(blockedCorr.status).toBe(400);

    // Analytics endpoint reflects real totals
    const analyticsRes = await request
      .get('/api/v1/meter-readings/analytics')
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.data.totalMeters).toBe(2);
    expect(analyticsRes.body.data.billsGeneratedCount).toBe(2);
  });

  it('enforces RBAC, inactive meter guard, and cross-tenant isolation', async () => {
    const meterRes = await request
      .post('/api/v1/meters')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA1._id.toString(),
        meterIdentifier: 'MTR-SEC-01',
        initialReading: 0,
        ratePerUnitPaise: 800
      });
    const meterId = meterRes.body.data._id;

    // TRAINER cannot register meter or list readings (403)
    expect(
      (
        await request
          .post('/api/v1/meters')
          .set('Authorization', `Bearer ${trainerA.accessToken}`)
          .send({
            customerId: customerA1._id.toString(),
            meterIdentifier: 'MTR-BLOCKED',
            ratePerUnitPaise: 800
          })
      ).status
    ).toBe(403);

    // RECEPTIONIST can record reading, cannot confirm or correct or invoice
    const recRead = await request
      .post('/api/v1/meter-readings')
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({ meterId, currentReading: 25 });
    expect(recRead.status).toBe(201);
    const readingId = recRead.body.data._id;

    expect(
      (
        await request
          .post(`/api/v1/meter-readings/${readingId}/confirm`)
          .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      ).status
    ).toBe(403);

    expect(
      (
        await request
          .patch(`/api/v1/meter-readings/${readingId}/correct`)
          .set('Authorization', `Bearer ${receptionistA.accessToken}`)
          .send({ currentReading: 30, reason: 'Receptionist attempt' })
      ).status
    ).toBe(403);

    // ACCOUNTANT can generate invoice
    await request
      .post(`/api/v1/meter-readings/${readingId}/confirm`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`);
    expect(
      (
        await request
          .post(`/api/v1/meter-readings/${readingId}/invoice`)
          .set('Authorization', `Bearer ${accountantA.accessToken}`)
      ).status
    ).toBe(201);

    // Deactivate meter -> new reading blocked (400)
    await request
      .patch(`/api/v1/meters/${meterId}/status`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ status: MeterStatus.INACTIVE });
    expect(
      (
        await request
          .post('/api/v1/meter-readings')
          .set('Authorization', `Bearer ${ctxA.accessToken}`)
          .send({ meterId, currentReading: 50, readingDate: '2026-09-01T10:00:00.000Z' })
      ).status
    ).toBe(400);

    // Tenant B isolated from Tenant A meters and readings
    expect(
      (
        await request
          .get(`/api/v1/meters/${meterId}`)
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
      ).status
    ).toBe(404);
    expect(
      (
        await request
          .get(`/api/v1/meter-readings/${readingId}`)
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
      ).status
    ).toBe(404);
    expect(
      (
        await request
          .patch(`/api/v1/meter-readings/${readingId}/correct`)
          .set('Authorization', `Bearer ${ctxB.accessToken}`)
          .send({ currentReading: 10, reason: 'Cross tenant' })
      ).status
    ).toBe(404);
  });
});

