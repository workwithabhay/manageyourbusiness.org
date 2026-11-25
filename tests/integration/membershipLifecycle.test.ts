import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomChargeModel } from '../../src/modules/custom-charges/customCharge.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomChargeType } from '../../src/shared/enums/customCharge.enum';
import { CustomerMembershipStatus, DiscountType } from '../../src/shared/enums/customerMembership.enum';
import { InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Integration: Customer Membership Lifecycle & Renewal Engine', () => {
  let context: any;
  let customer: any;
  let activePlan: any;
  let admissionCharge: any;

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Iron Gym' });

    // Seed customer
    customer = await CustomerModel.create({
      tenantId: context.tenant._id,
      branchId: context.branch._id,
      customerCode: 'CUST-0001',
      firstName: 'Karan',
      lastName: 'Ahuja',
      fullName: 'Karan Ahuja',
      phone: '9899011223',
      normalizedPhone: '9899011223',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    // Seed plan (3 Months)
    activePlan = await MembershipPlanModel.create({
      tenantId: context.tenant._id,
      name: 'Quarterly Fitness',
      code: 'QTR-FIT',
      duration: 3,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 600000, // 6,000 INR
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      applicableBranchIds: [context.branch._id],
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    // Seed custom charge
    admissionCharge = await CustomChargeModel.create({
      tenantId: context.tenant._id,
      name: 'Registration Fee',
      amount: 50000, // 500 INR
      currency: 'INR',
      type: CustomChargeType.ONE_TIME,
      isTaxable: false,
      applicableBranchIds: [context.branch._id],
      createdBy: context.user._id,
      updatedBy: context.user._id
    });
  });

  describe('Membership Creation & Atomic Invoicing', () => {
    let createdMembershipId: string;
    let createdInvoiceId: string;

    it('Step 1: Creates membership with custom charges, discount and generates issued invoice', async () => {
      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          customerId: customer._id.toString(),
          planId: activePlan._id.toString(),
          branchId: context.branch._id.toString(),
          startDate: '2026-06-01T00:00:00.000Z',
          customChargeIds: [admissionCharge._id.toString()],
          discount: {
            type: DiscountType.FIXED,
            value: 50000, // 500 INR discount
            reason: 'Inaugural promotion'
          }
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const { membership, invoice } = res.body.data;
      expect(membership).toBeDefined();
      expect(invoice).toBeDefined();

      // Price calculation: 600000 base + 50000 charge = 650000 subtotal. Discount: 50000. Total = 600000.
      expect(membership.basePrice).toBe(600000);
      expect(membership.totalAmount).toBe(600000);
      expect(membership.discount.amount).toBe(50000);
      expect(membership.customCharges).toHaveLength(1);
      expect(membership.customCharges[0].name).toBe('Registration Fee');

      // Date check: 3 months from 2026-06-01 -> 2026-09-01
      const startDate = new Date(membership.startDate);
      const endDate = new Date(membership.endDate);
      expect(startDate.getUTCMonth()).toBe(5); // June (0-indexed 5)
      expect(endDate.getUTCMonth()).toBe(8); // September (0-indexed 8)
      expect(endDate.getUTCDate()).toBe(1);

      // Verify invoice linkage
      expect(invoice.membershipId.toString()).toBe(membership._id.toString());
      expect(invoice.customerId.toString()).toBe(customer._id.toString());
      expect(invoice.status).toBe(InvoiceStatus.ISSUED);
      expect(invoice.totalAmount).toBe(600000);
      expect(invoice.lineItems).toHaveLength(2); // Plan + Custom Charge

      createdMembershipId = membership._id;
      createdInvoiceId = invoice._id;
    });

    it('Step 2: Rejects overlapping membership creation for same customer and period', async () => {
      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          customerId: customer._id.toString(),
          planId: activePlan._id.toString(),
          branchId: context.branch._id.toString(),
          startDate: '2026-07-01T00:00:00.000Z' // Inside June 1 - Sept 1 window
        });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ErrorCodes.MEMBERSHIP_OVERLAP_CONFLICT);
    });

    it('Step 3: Fetches customer details and verifies memberships & invoices attached', async () => {
      const res = await request
        .get(`/api/v1/customers/${customer._id}`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data._id.toString()).toBe(customer._id.toString());
      expect(res.body.data.memberships).toHaveLength(1);
      expect(res.body.data.invoices).toHaveLength(1);
      expect(res.body.data.memberships[0]._id.toString()).toBe(createdMembershipId);
      expect(res.body.data.invoices[0]._id.toString()).toBe(createdInvoiceId);
    });

    it('Step 4: Places membership ON_HOLD (pause)', async () => {
      // First ensure status is ACTIVE
      await CustomerMembershipModel.findByIdAndUpdate(createdMembershipId, {
        status: CustomerMembershipStatus.ACTIVE
      });

      const res = await request
        .post(`/api/v1/memberships/${createdMembershipId}/hold`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ reason: 'Traveling for official work' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(CustomerMembershipStatus.ON_HOLD);
      expect(res.body.data.holdHistory).toHaveLength(1);
      expect(res.body.data.holdHistory[0].reason).toBe('Traveling for official work');
    });

    it('Step 5: Reactivates membership and extends endDate by hold duration', async () => {
      // Artificially simulate 10 days on hold
      const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
      await CustomerMembershipModel.updateOne(
        { _id: createdMembershipId, 'holdHistory.0': { $exists: true } },
        { $set: { 'holdHistory.0.holdStartDate': tenDaysAgo } }
      );

      const beforeReactivation = await CustomerMembershipModel.findById(createdMembershipId);
      const originalEndDate = beforeReactivation!.endDate;

      const res = await request
        .post(`/api/v1/memberships/${createdMembershipId}/reactivate`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(CustomerMembershipStatus.ACTIVE);

      const updatedEndDate = new Date(res.body.data.endDate);
      expect(updatedEndDate.getTime()).toBeGreaterThan(originalEndDate.getTime());
      expect(res.body.data.holdHistory[0].daysOnHold).toBeGreaterThanOrEqual(10);
    });

    it('Step 6: Renews membership extending from current end date with new invoice', async () => {
      const currentDoc = await CustomerMembershipModel.findById(createdMembershipId);
      const currentEnd = currentDoc!.endDate;

      const res = await request
        .post(`/api/v1/memberships/${createdMembershipId}/renew`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({});

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const { membership: renewedMembership, invoice: renewalInvoice } = res.body.data;

      // Start date should equal previous membership's end date
      expect(new Date(renewedMembership.startDate).toISOString()).toBe(currentEnd.toISOString());
      expect(renewedMembership.previousMembershipId.toString()).toBe(createdMembershipId);
      expect(renewalInvoice).toBeDefined();

      // Original membership should be marked renewed
      const updatedOriginal = await CustomerMembershipModel.findById(createdMembershipId);
      expect(updatedOriginal!.renewedToMembershipId!.toString()).toBe(renewedMembership._id.toString());
    });

    it('Step 7: Cancels membership with reason', async () => {
      const res = await request
        .post(`/api/v1/memberships/${createdMembershipId}/cancel`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ reason: 'Relocating to another city' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(CustomerMembershipStatus.CANCELLED);
      expect(res.body.data.cancellation.reason).toBe('Relocating to another city');
    });
  });
});

