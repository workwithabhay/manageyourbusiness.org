import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomChargeModel } from '../../src/modules/custom-charges/customCharge.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { PlanDurationUnit, PlanStatus, BillingInterval } from '../../src/shared/enums/membershipPlan.enum';
import { CustomChargeType } from '../../src/shared/enums/customCharge.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';
import { InvoiceStatus } from '../../src/shared/enums/invoice.enum';

const app = createApp();
const request = supertest(app);

describe('Audit: Recurring Billing, Independent Payment Frequencies & Invoice Immutability', () => {
  let context: any;
  let customer: any;
  let annualMonthlyPlan: any;
  let oneTimeKitCharge: any;
  let recurringLockerCharge: any;

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Prime Fitness Club' });

    // Seed customer
    customer = await CustomerModel.create({
      tenantId: context.tenant._id,
      branchId: context.branch._id,
      customerCode: 'CUST-AUDIT-01',
      firstName: 'Manish',
      lastName: 'Pandey',
      fullName: 'Manish Pandey',
      phone: '9811009988',
      normalizedPhone: '9811009988',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    // 1-Year Membership with Monthly Recurring Billing (12 periods)
    annualMonthlyPlan = await MembershipPlanModel.create({
      tenantId: context.tenant._id,
      name: 'Annual Pass - Monthly Billing',
      code: 'ANNUAL-MONTHLY',
      duration: 1,
      durationUnit: PlanDurationUnit.YEARS,
      billingInterval: BillingInterval.MONTHLY,
      price: 200000, // 2,000 INR per month (minor units)
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      applicableBranchIds: [context.branch._id],
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    // One-Time Admission Fee (only for Period 1)
    oneTimeKitCharge = await CustomChargeModel.create({
      tenantId: context.tenant._id,
      name: 'Welcome Kit & RFID Tag',
      amount: 100000, // 1,000 INR
      currency: 'INR',
      type: CustomChargeType.ONE_TIME,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    // Recurring Monthly Locker Rental (applies every period)
    recurringLockerCharge = await CustomChargeModel.create({
      tenantId: context.tenant._id,
      name: 'Deluxe Locker Rental',
      amount: 30000, // 300 INR per month
      currency: 'INR',
      type: CustomChargeType.RECURRING,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    await CustomerMembershipModel.syncIndexes();
    await InvoiceModel.syncIndexes();
  });

  describe('1. Membership Duration Independent from Payment Frequency', () => {
    let membershipId: string;
    let initialInvoiceId: string;

    it('creates a 1-year membership with 12 monthly billing periods and generates Period 1 invoice', async () => {
      const startDate = '2026-01-31T00:00:00.000Z'; // Month-end date

      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          customerId: customer._id.toString(),
          planId: annualMonthlyPlan._id.toString(),
          branchId: context.branch._id.toString(),
          startDate,
          customChargeIds: [
            oneTimeKitCharge._id.toString(),
            recurringLockerCharge._id.toString()
          ]
        });

      expect(res.status).toBe(201);
      const { membership, invoice } = res.body.data;
      membershipId = membership._id;
      initialInvoiceId = invoice._id;

      // Overall membership: 1 Year (Jan 31, 2026 to Jan 31, 2027)
      expect(membership.billingInterval).toBe(BillingInterval.MONTHLY);
      expect(membership.currentBillingPeriod.periodIndex).toBe(1);
      expect(membership.currentBillingPeriod.totalPeriods).toBe(12);

      // Period 1 end date must accurately clamp Jan 31 + 1 month to Feb 28, 2026
      const period1End = new Date(membership.currentBillingPeriod.endDate);
      expect(period1End.getUTCFullYear()).toBe(2026);
      expect(period1End.getUTCMonth()).toBe(1); // February
      expect(period1End.getUTCDate()).toBe(28); // Clamped to 28 in non-leap year

      // Initial invoice must be linked to Period 1
      expect(invoice.membershipId.toString()).toBe(membershipId);
      expect(invoice.billingPeriod.periodIndex).toBe(1);
      expect(invoice.billingPeriod.totalPeriods).toBe(12);

      // Period 1 has both ONE_TIME (kit) and RECURRING (locker) charges:
      // Base: 200000 + Kit: 100000 + Locker: 30000 = 330000
      expect(invoice.totalAmount).toBe(330000);
      expect(invoice.lineItems).toHaveLength(3); // Plan + Kit + Locker
    });

    it('generates Period 2 invoice with only RECURRING charges and advances billing period', async () => {
      const res = await request
        .post(`/api/v1/memberships/${membershipId}/billing-periods/next-invoice`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({});

      expect(res.status).toBe(201);
      const { membership, invoice } = res.body.data;

      // Membership billing period advanced to 2 of 12
      expect(membership.currentBillingPeriod.periodIndex).toBe(2);
      expect(membership.currentBillingPeriod.totalPeriods).toBe(12);

      // Invoice linked to Period 2
      expect(invoice.membershipId.toString()).toBe(membershipId);
      expect(invoice.billingPeriod.periodIndex).toBe(2);
      expect(invoice.billingPeriod.totalPeriods).toBe(12);

      // Period 2 must NOT include ONE_TIME kit charge, only RECURRING locker charge:
      // Base: 200000 + Locker: 30000 = 230000
      expect(invoice.totalAmount).toBe(230000);
      expect(invoice.lineItems).toHaveLength(2); // Plan + Locker (Kit excluded!)
      expect(invoice.lineItems.some((l: any) => l.description.includes('Kit'))).toBe(false);
    });

    it('idempotently returns existing invoice when re-requesting Period 2 without duplicate generation', async () => {
      const res = await request
        .post(`/api/v1/memberships/${membershipId}/billing-periods/next-invoice`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ periodIndex: 2 });

      expect(res.status).toBe(201);
      expect(res.body.data.invoice.billingPeriod.periodIndex).toBe(2);

      // Verify in database that only ONE invoice exists for Period 2
      const count = await InvoiceModel.countDocuments({
        tenantId: context.tenant._id,
        membershipId,
        'billingPeriod.periodIndex': 2
      });
      expect(count).toBe(1);
    });

    it('advances periods sequentially up to totalPeriods and blocks further generation', async () => {
      // Fast-forward membership to period 12
      const membershipDoc = await CustomerMembershipModel.findById(membershipId);
      membershipDoc!.currentBillingPeriod.periodIndex = 12;
      await membershipDoc!.save();

      const res = await request
        .post(`/api/v1/memberships/${membershipId}/billing-periods/next-invoice`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('All billing periods for this membership have already been invoiced');
    });
  });

  describe('2. Renewal Preservation of Historical Plan & Recurring Charges', () => {
    it('preserves recurring custom charges across renewals when not explicitly overridden', async () => {
      const renewalCustomer = await CustomerModel.create({
        tenantId: context.tenant._id,
        branchId: context.branch._id,
        customerCode: 'CUST-RENEW-01',
        firstName: 'Renewal',
        lastName: 'Customer',
        fullName: 'Renewal Customer',
        phone: '9811009999',
        normalizedPhone: '9811009999',
        countryCallingCode: '+91',
        status: 'ACTIVE',
        registrationSource: 'MANUAL',
        registeredAt: new Date()
      });

      // Create an active quarterly membership with locker charge
      const quarterlyPlan = await MembershipPlanModel.create({
        tenantId: context.tenant._id,
        name: 'Quarterly Pass',
        duration: 3,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 500000,
        currency: 'INR',
        status: PlanStatus.ACTIVE,
        createdBy: context.user._id,
        updatedBy: context.user._id
      });

      const memberRes = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          customerId: renewalCustomer._id.toString(),
          planId: quarterlyPlan._id.toString(),
          branchId: context.branch._id.toString(),
          customChargeIds: [recurringLockerCharge._id.toString()]
        });

      expect(memberRes.status).toBe(201);
      const originalMembershipId = memberRes.body.data.membership._id;

      // Renew without passing customChargeIds
      const renewRes = await request
        .post(`/api/v1/memberships/${originalMembershipId}/renew`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({});

      expect(renewRes.status).toBe(201);
      const renewedMembership = renewRes.body.data.membership;

      // Recurring locker charge must be preserved on renewal
      expect(renewedMembership.customCharges).toHaveLength(1);
      expect(renewedMembership.customCharges[0].name).toBe('Deluxe Locker Rental');
      expect(renewedMembership.customCharges[0].amount).toBe(30000);
    });
  });

  describe('3. Invoice Immutability & Audit Integrity', () => {
    it('guarantees no ordinary update endpoints exist to mutate issued invoices', async () => {
      const anyInvoice = await InvoiceModel.findOne({ tenantId: context.tenant._id });

      // Attempting PUT /api/v1/invoices/:id must be 404 (Route does not exist)
      const putRes = await request
        .put(`/api/v1/invoices/${anyInvoice!._id}`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ totalAmount: 100 });

      expect(putRes.status).toBe(404);

      // Attempting PATCH /api/v1/invoices/:id must be 404
      const patchRes = await request
        .patch(`/api/v1/invoices/${anyInvoice!._id}`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ lineItems: [] });

      expect(patchRes.status).toBe(404);
    });

    it('voiding an invoice preserves original snapshots, line items, and records audit trail', async () => {
      const invoice = await InvoiceModel.findOne({
        tenantId: context.tenant._id,
        status: InvoiceStatus.ISSUED
      });

      const originalTotal = invoice!.totalAmount;
      const originalLineItemsCount = invoice!.lineItems.length;

      const voidRes = await request
        .post(`/api/v1/invoices/${invoice!._id}/void`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ reason: 'Audit cancellation test' });

      expect(voidRes.status).toBe(200);
      expect(voidRes.body.data.status).toBe(InvoiceStatus.VOID);
      expect(voidRes.body.data.voidDetails.reason).toBe('Audit cancellation test');
      expect(voidRes.body.data.voidDetails.voidedAt).toBeDefined();

      // Ensure financial figures and line items were preserved verbatim
      expect(voidRes.body.data.totalAmount).toBe(originalTotal);
      expect(voidRes.body.data.lineItems).toHaveLength(originalLineItemsCount);
    });
  });
});

