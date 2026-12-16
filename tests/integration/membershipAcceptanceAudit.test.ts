import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import {
  BillingInterval,
  PlanDurationUnit,
  PlanStatus
} from '../../src/shared/enums/membershipPlan.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';
import { InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Acceptance Audit: Feature 6 Membership Plans & Customer Memberships', () => {
  let ctxA: any;
  let ctxB: any;
  let trainerA: any;
  let accountantA: any;
  let receptionistA: any;
  let managerA: any;

  async function createCustomer(ctx: any, suffix: string, phone: string) {
    return CustomerModel.create({
      tenantId: ctx.tenant._id,
      branchId: ctx.branch._id,
      customerCode: `CUST-AUD-${suffix}`,
      firstName: 'Audit',
      lastName: suffix,
      fullName: `Audit ${suffix}`,
      phone,
      normalizedPhone: phone,
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });
  }

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'Audit Tenant A' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'Audit Tenant B' });
    trainerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.TRAINER);
    accountantA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.ACCOUNTANT);
    receptionistA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);
    managerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.MANAGER);

    await CustomerMembershipModel.syncIndexes();
    await InvoiceModel.syncIndexes();
  });

  describe('1. Renewal Correctness', () => {
    it('renews before expiry without shortening existing term or creating unintended overlap', async () => {
      const cust = await createCustomer(ctxA, 'R1', '9800000001');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Audit 1M Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      const start = new Date('2026-06-01T00:00:00.000Z');
      const createRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString(),
          startDate: start.toISOString()
        });
      expect(createRes.status).toBe(201);
      const original = createRes.body.data.membership;
      expect(new Date(original.endDate).toISOString()).toBe('2026-07-01T00:00:00.000Z');

      // Force ACTIVE to simulate early renewal while currently active
      await CustomerMembershipModel.findByIdAndUpdate(original._id, {
        status: CustomerMembershipStatus.ACTIVE
      });

      const renewRes = await request
        .post(`/api/v1/memberships/${original._id}/renew`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({});

      expect(renewRes.status).toBe(201);
      const renewed = renewRes.body.data.membership;
      expect(new Date(renewed.startDate).toISOString()).toBe('2026-07-01T00:00:00.000Z');
      expect(new Date(renewed.endDate).toISOString()).toBe('2026-08-01T00:00:00.000Z');

      // Original endDate must remain unchanged
      const originalAfter = await CustomerMembershipModel.findById(original._id);
      expect(originalAfter!.endDate.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    });

    it('renews on exact expiry date starting from previous endDate', async () => {
      const cust = await createCustomer(ctxA, 'R2', '9800000002');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Audit 30D Plan',
        duration: 30,
        durationUnit: PlanDurationUnit.DAYS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const createRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString(),
          startDate: thirtyDaysAgo.toISOString()
        });
      expect(createRes.status).toBe(201);
      const original = createRes.body.data.membership;

      const renewRes = await request
        .post(`/api/v1/memberships/${original._id}/renew`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({});
      expect(renewRes.status).toBe(201);
      const renewed = renewRes.body.data.membership;
      expect(new Date(renewed.startDate).toISOString()).toBe(
        new Date(original.endDate).toISOString()
      );
    });

    it('renews EXPIRED membership (after expiry) starting from today or requested startDate', async () => {
      const cust = await createCustomer(ctxA, 'R3', '9800000003');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Audit Expired Renewal Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      const oldStart = new Date('2025-01-01T00:00:00.000Z');
      const createRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString(),
          startDate: oldStart.toISOString()
        });
      expect(createRes.status).toBe(201);
      const original = createRes.body.data.membership;

      await CustomerMembershipModel.findByIdAndUpdate(original._id, {
        status: CustomerMembershipStatus.EXPIRED
      });

      const afterExpiryStart = '2026-09-15T00:00:00.000Z';
      const renewRes = await request
        .post(`/api/v1/memberships/${original._id}/renew`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ startDate: afterExpiryStart });

      expect(renewRes.status).toBe(201);
      expect(new Date(renewRes.body.data.membership.startDate).toISOString()).toBe(
        afterExpiryStart
      );
      expect(new Date(renewRes.body.data.membership.endDate).toISOString()).toBe(
        '2026-10-15T00:00:00.000Z'
      );
    });

    it('rejects renewal of CANCELLED and ON_HOLD memberships', async () => {
      const cust = await createCustomer(ctxA, 'R4', '9800000004');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Audit Reject Renewal Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      const memId = res.body.data.membership._id;

      // Put ON_HOLD -> renewal must fail with 400
      await request
        .post(`/api/v1/memberships/${memId}/hold`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'Audit hold' });

      const holdRenewRes = await request
        .post(`/api/v1/memberships/${memId}/renew`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({});
      expect(holdRenewRes.status).toBe(400);

      // Cancel -> renewal must fail with 400
      await request
        .post(`/api/v1/memberships/${memId}/cancel`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'Audit cancel' });

      const cancelRenewRes = await request
        .post(`/api/v1/memberships/${memId}/renew`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({});
      expect(cancelRenewRes.status).toBe(400);
    });
  });

  describe('2 & 3. Historical Pricing & Invoice/Payment Integrity', () => {
    it('preserves historical membership and invoice amounts (₹1,000) after plan price changes to ₹1,200', async () => {
      const cust = await createCustomer(ctxA, 'HP1', '9800000005');

      const planRes = await request
        .post('/api/v1/membership-plans')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          name: 'Historical Price Plan',
          duration: 1,
          durationUnit: PlanDurationUnit.MONTHS,
          price: 100000 // ₹1,000
        });
      expect(planRes.status).toBe(201);
      const planId = planRes.body.data._id;

      const idempotencyKey = `HIST-${Date.now()}`;
      const assignRes1 = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId,
          branchId: ctxA.branch._id.toString(),
          idempotencyKey
        });
      expect(assignRes1.status).toBe(201);
      const { membership, invoice } = assignRes1.body.data;

      // Unpaid invoice integrity
      expect(invoice.status).toBe(InvoiceStatus.ISSUED);
      expect(invoice.paidAmount).toBe(0);
      expect(invoice.outstandingBalance).toBe(100000);
      expect(invoice.totalAmount).toBe(100000);

      // Repeated assignment with same idempotencyKey must not duplicate
      const assignRes2 = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId,
          branchId: ctxA.branch._id.toString(),
          idempotencyKey
        });
      expect(assignRes2.body.data.membership._id).toBe(membership._id);
      const memCount = await CustomerMembershipModel.countDocuments({
        tenantId: ctxA.tenant._id,
        idempotencyKey
      });
      expect(memCount).toBe(1);

      // Change plan price to ₹1,200 (120000 paise)
      const updatePlanRes = await request
        .put(`/api/v1/membership-plans/${planId}`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ price: 120000 });
      expect(updatePlanRes.status).toBe(200);
      expect(updatePlanRes.body.data.price).toBe(120000);

      // Inspect existing membership & invoice -> must still be ₹1,000 (100000 paise)
      const memGetRes = await request
        .get(`/api/v1/memberships/${membership._id}`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`);
      expect(memGetRes.status).toBe(200);
      expect(memGetRes.body.data.basePrice).toBe(100000);
      expect(memGetRes.body.data.totalAmount).toBe(100000);
      expect(memGetRes.body.data.planSnapshot.price).toBe(100000);

      const invGetRes = await request
        .get(`/api/v1/invoices/${invoice._id}`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`);
      expect(invGetRes.status).toBe(200);
      expect(invGetRes.body.data.totalAmount).toBe(100000);
      expect(invGetRes.body.data.lineItems[0].unitPrice).toBe(100000);
      expect(invGetRes.body.data.status).toBe(InvoiceStatus.ISSUED);
    });
  });

  describe('4. Lifecycle Invalid Transitions, Concurrency & Plan Deactivation', () => {
    it('enforces invalid state transitions and blocks assignment of deactivated plan', async () => {
      const cust = await createCustomer(ctxA, 'LC1', '9800000006');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Lifecycle Guard Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      // Create membership
      const memRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      const memId = memRes.body.data.membership._id;

      // Cannot reactivate ACTIVE membership
      const reactivateActive = await request
        .post(`/api/v1/memberships/${memId}/reactivate`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`);
      expect(reactivateActive.status).toBe(400);

      // Hold -> cannot hold again
      await request
        .post(`/api/v1/memberships/${memId}/hold`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'First hold' });
      const doubleHold = await request
        .post(`/api/v1/memberships/${memId}/hold`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'Second hold' });
      expect(doubleHold.status).toBe(400);

      // Cancel -> cannot cancel again or hold
      await request
        .post(`/api/v1/memberships/${memId}/cancel`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'Done' });
      const doubleCancel = await request
        .post(`/api/v1/memberships/${memId}/cancel`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ reason: 'Again' });
      expect(doubleCancel.status).toBe(400);

      // Deactivate plan -> assignment must fail
      await request
        .patch(`/api/v1/membership-plans/${plan._id}/status`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ status: PlanStatus.INACTIVE });

      const cust2 = await createCustomer(ctxA, 'LC2', '9800000007');
      const assignDeactivated = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust2._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      expect(assignDeactivated.status).toBe(400);
    });

    it('handles simultaneous renewal without key and simultaneous cancel + renew safely', async () => {
      const cust = await createCustomer(ctxA, 'CON1', '9800000008');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Simultaneous Audit Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      // Case A: Two simultaneous renewals WITHOUT idempotencyKey
      const m1Res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      const m1Id = m1Res.body.data.membership._id;

      const [r1, r2] = await Promise.all([
        request
          .post(`/api/v1/memberships/${m1Id}/renew`)
          .set('Authorization', `Bearer ${ctxA.accessToken}`)
          .send({}),
        request
          .post(`/api/v1/memberships/${m1Id}/renew`)
          .set('Authorization', `Bearer ${ctxA.accessToken}`)
          .send({})
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([201, 409]);
      const renewalCount = await CustomerMembershipModel.countDocuments({
        previousMembershipId: m1Id
      });
      expect(renewalCount).toBe(1);

      // Case B: Simultaneous cancel and renew on a fresh membership
      const cust2 = await createCustomer(ctxA, 'CON2', '9800000009');
      const m2Res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: cust2._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      const m2Id = m2Res.body.data.membership._id;

      const [cancelRes, renewRes] = await Promise.all([
        request
          .post(`/api/v1/memberships/${m2Id}/cancel`)
          .set('Authorization', `Bearer ${ctxA.accessToken}`)
          .send({ reason: 'Simultaneous cancel' }),
        request
          .post(`/api/v1/memberships/${m2Id}/renew`)
          .set('Authorization', `Bearer ${ctxA.accessToken}`)
          .send({})
      ]);

      expect([200, 400, 409]).toContain(cancelRes.status);
      expect([201, 400, 409]).toContain(renewRes.status);

      const m2Final = await CustomerMembershipModel.findById(m2Id);
      // Either cancel won before renew (no renewal created), or renew won
      const m2Renewals = await CustomerMembershipModel.countDocuments({
        previousMembershipId: m2Id
      });
      if (m2Final!.status === CustomerMembershipStatus.CANCELLED && renewRes.status !== 201) {
        expect(m2Renewals).toBe(0);
      }
    });
  });

  describe('5. Role-Based Access Control (RBAC Matrix)', () => {
    it('enforces exact role permissions across plans, assignments, renewals, hold/cancel, and invoices', async () => {
      const cust = await createCustomer(ctxA, 'RBAC1', '9800000010');
      const plan = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'RBAC Audit Plan',
        duration: 3,
        durationUnit: PlanDurationUnit.MONTHS,
        billingInterval: BillingInterval.MONTHLY,
        price: 300000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      // TRAINER & ACCOUNTANT cannot create or edit plans
      for (const staff of [trainerA, accountantA, receptionistA]) {
        const createPlanRes = await request
          .post('/api/v1/membership-plans')
          .set('Authorization', `Bearer ${staff.accessToken}`)
          .send({
            name: 'Blocked Plan',
            duration: 1,
            durationUnit: PlanDurationUnit.MONTHS,
            price: 100000
          });
        expect(createPlanRes.status).toBe(403);

        const editPlanRes = await request
          .put(`/api/v1/membership-plans/${plan._id}`)
          .set('Authorization', `Bearer ${staff.accessToken}`)
          .send({ price: 50000 });
        expect(editPlanRes.status).toBe(403);
      }

      // TRAINER & ACCOUNTANT cannot assign or renew memberships
      for (const staff of [trainerA, accountantA]) {
        const assignRes = await request
          .post('/api/v1/memberships')
          .set('Authorization', `Bearer ${staff.accessToken}`)
          .send({
            customerId: cust._id.toString(),
            planId: plan._id.toString(),
            branchId: ctxA.branch._id.toString()
          });
        expect(assignRes.status).toBe(403);
      }

      // RECEPTIONIST can assign membership
      const recAssignRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${receptionistA.accessToken}`)
        .send({
          customerId: cust._id.toString(),
          planId: plan._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      expect(recAssignRes.status).toBe(201);
      const memId = recAssignRes.body.data.membership._id;

      // RECEPTIONIST, TRAINER, ACCOUNTANT cannot hold or cancel memberships
      for (const staff of [receptionistA, trainerA, accountantA]) {
        const holdRes = await request
          .post(`/api/v1/memberships/${memId}/hold`)
          .set('Authorization', `Bearer ${staff.accessToken}`)
          .send({ reason: 'Unauthorized hold' });
        expect(holdRes.status).toBe(403);

        const cancelRes = await request
          .post(`/api/v1/memberships/${memId}/cancel`)
          .set('Authorization', `Bearer ${staff.accessToken}`)
          .send({ reason: 'Unauthorized cancel' });
        expect(cancelRes.status).toBe(403);
      }

      // TRAINER cannot renew or generate billing invoice
      const trainerRenewRes = await request
        .post(`/api/v1/memberships/${memId}/renew`)
        .set('Authorization', `Bearer ${trainerA.accessToken}`)
        .send({});
      expect(trainerRenewRes.status).toBe(403);

      const trainerNextInv = await request
        .post(`/api/v1/memberships/${memId}/billing-periods/next-invoice`)
        .set('Authorization', `Bearer ${trainerA.accessToken}`)
        .send({});
      expect(trainerNextInv.status).toBe(403);

      // MANAGER can hold & reactivate
      const mgrHold = await request
        .post(`/api/v1/memberships/${memId}/hold`)
        .set('Authorization', `Bearer ${managerA.accessToken}`)
        .send({ reason: 'Manager hold' });
      expect(mgrHold.status).toBe(200);
    });
  });

  describe('6. Comprehensive Tenant Isolation', () => {
    it('denies Tenant B direct API access to Tenant A plans, memberships, customer history, renewals, and invoices', async () => {
      const custA = await createCustomer(ctxA, 'ISO1', '9800000011');
      const planA = await MembershipPlanModel.create({
        tenantId: ctxA.tenant._id,
        name: 'Tenant A Isolated Plan',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 150000,
        status: PlanStatus.ACTIVE,
        createdBy: ctxA.user._id,
        updatedBy: ctxA.user._id
      });

      const assignRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({
          customerId: custA._id.toString(),
          planId: planA._id.toString(),
          branchId: ctxA.branch._id.toString()
        });
      const memAId = assignRes.body.data.membership._id;
      const invAId = assignRes.body.data.invoice._id;

      // Cross-tenant plan access -> 404
      expect(
        (
          await request
            .get(`/api/v1/membership-plans/${planA._id}`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
        ).status
      ).toBe(404);
      expect(
        (
          await request
            .put(`/api/v1/membership-plans/${planA._id}`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
            .send({ price: 100 })
        ).status
      ).toBe(404);
      expect(
        (
          await request
            .delete(`/api/v1/membership-plans/${planA._id}`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
        ).status
      ).toBe(404);

      // Cross-tenant membership access, hold, cancel, renew -> 404
      expect(
        (
          await request
            .get(`/api/v1/memberships/${memAId}`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
        ).status
      ).toBe(404);
      expect(
        (
          await request
            .post(`/api/v1/memberships/${memAId}/hold`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
            .send({ reason: 'Cross tenant' })
        ).status
      ).toBe(404);
      expect(
        (
          await request
            .post(`/api/v1/memberships/${memAId}/cancel`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
            .send({ reason: 'Cross tenant' })
        ).status
      ).toBe(404);
      expect(
        (
          await request
            .post(`/api/v1/memberships/${memAId}/renew`)
            .set('Authorization', `Bearer ${ctxB.accessToken}`)
            .send({})
        ).status
      ).toBe(404);

      // Cross-tenant customer membership history -> empty
      const histRes = await request
        .get(`/api/v1/memberships?customerId=${custA._id}`)
        .set('Authorization', `Bearer ${ctxB.accessToken}`);
      expect(histRes.status).toBe(200);
      expect(histRes.body.data).toHaveLength(0);

      // Cross-tenant invoice access -> 404 & empty
      const invRes = await request
        .get(`/api/v1/invoices/${invAId}`)
        .set('Authorization', `Bearer ${ctxB.accessToken}`);
      expect(invRes.status).toBe(404);
      expect(invRes.body.error.code).toBe(ErrorCodes.INVOICE_NOT_FOUND);
    });
  });
});

