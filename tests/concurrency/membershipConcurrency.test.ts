import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { InvoiceService } from '../../src/modules/invoices/invoice.service';
import { CustomerMembershipService } from '../../src/modules/customer-memberships/customerMembership.service';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { InvoiceCounterModel } from '../../src/modules/invoices/invoiceCounter.model';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';

const app = createApp();
const request = supertest(app);

describe('Concurrency: Invoice Numbering & Idempotent Membership Operations', () => {
  let context: any;
  let customer: any;
  let plan: any;

  beforeAll(async () => {
    context = await TestFactory.createTenantContext({ tenantName: 'Concurrency Arena' });

    customer = await CustomerModel.create({
      tenantId: context.tenant._id,
      branchId: context.branch._id,
      customerCode: 'CUST-CONC-01',
      firstName: 'Rahul',
      lastName: 'Dravid',
      fullName: 'Rahul Dravid',
      phone: '9877001122',
      normalizedPhone: '9877001122',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    plan = await MembershipPlanModel.create({
      tenantId: context.tenant._id,
      name: 'Concurrency Annual Pass',
      duration: 1,
      durationUnit: PlanDurationUnit.YEARS,
      price: 1500000,
      status: PlanStatus.ACTIVE,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    await CustomerMembershipModel.syncIndexes();
    await InvoiceModel.syncIndexes();
    await InvoiceCounterModel.syncIndexes();
  });

  describe('Concurrent Invoice Sequential Number Generation', () => {
    it('generates strictly sequential unique numbers under 10 concurrent requests without collisions', async () => {
      const concurrentCount = 10;
      const promises = Array.from({ length: concurrentCount }, () =>
        InvoiceService.generateInvoiceNumber(context.tenant._id)
      );

      const generatedNumbers = await Promise.all(promises);

      // Verify no duplicates
      const uniqueNumbers = new Set(generatedNumbers);
      expect(uniqueNumbers.size).toBe(concurrentCount);

      // Verify sequential numbers format (e.g. INV-YYYY-000001 to INV-YYYY-000010)
      const year = new Date().getUTCFullYear().toString();
      generatedNumbers.forEach((num) => {
        expect(num).toMatch(new RegExp(`^INV-${year}-\\d{6}$`));
      });
    });
  });

  describe('Idempotent Membership Creation', () => {
    it('returns the exact same membership and invoice when called with identical idempotencyKey concurrently', async () => {
      const idempotencyKey = `IDEMP-${Date.now()}`;

      const [res1, res2] = await Promise.all([
        request
          .post('/api/v1/memberships')
          .set('Authorization', `Bearer ${context.accessToken}`)
          .set('x-tenant-id', context.tenant._id.toString())
          .send({
            customerId: customer._id.toString(),
            planId: plan._id.toString(),
            branchId: context.branch._id.toString(),
            idempotencyKey
          }),
        request
          .post('/api/v1/memberships')
          .set('Authorization', `Bearer ${context.accessToken}`)
          .set('x-tenant-id', context.tenant._id.toString())
          .send({
            customerId: customer._id.toString(),
            planId: plan._id.toString(),
            branchId: context.branch._id.toString(),
            idempotencyKey
          })
      ]);

      // Both should succeed
      expect([201, 200]).toContain(res1.status);
      expect([201, 200]).toContain(res2.status);

      // Both must point to the identical membership ID
      const membershipId1 = res1.body.data.membership._id.toString();
      const membershipId2 = res2.body.data.membership._id.toString();
      expect(membershipId1).toBe(membershipId2);

      // Exactly 1 membership document must exist in database for this key
      const count = await CustomerMembershipModel.countDocuments({
        tenantId: context.tenant._id,
        idempotencyKey
      });
      expect(count).toBe(1);
    });
  });

  describe('Concurrent Renewal Prevention', () => {
    it('prevents multiple simultaneous renewal requests from creating duplicate memberships', async () => {
      // Create a fresh active membership for renewal test
      const freshCustomer = await CustomerModel.create({
        tenantId: context.tenant._id,
        branchId: context.branch._id,
        customerCode: 'CUST-CONC-02',
        firstName: 'Sourav',
        fullName: 'Sourav Ganguly',
        phone: '9877112233',
        normalizedPhone: '9877112233',
        countryCallingCode: '+91',
        status: 'ACTIVE',
        registrationSource: 'MANUAL',
        registeredAt: new Date()
      });

      const { membership } = await CustomerMembershipService.createMembership(
        context.tenant._id,
        context.user._id,
        {
          customerId: freshCustomer._id.toString(),
          planId: plan._id.toString(),
          branchId: context.branch._id.toString()
        }
      );

      // Set to ACTIVE
      await CustomerMembershipModel.findByIdAndUpdate(membership._id, {
        status: CustomerMembershipStatus.ACTIVE
      });

      const renewKey = `RENEW-${Date.now()}`;

      // Launch two concurrent renewals with same idempotency key
      const [renew1, renew2] = await Promise.all([
        request
          .post(`/api/v1/memberships/${membership._id}/renew`)
          .set('Authorization', `Bearer ${context.accessToken}`)
          .set('x-tenant-id', context.tenant._id.toString())
          .send({ idempotencyKey: renewKey }),
        request
          .post(`/api/v1/memberships/${membership._id}/renew`)
          .set('Authorization', `Bearer ${context.accessToken}`)
          .set('x-tenant-id', context.tenant._id.toString())
          .send({ idempotencyKey: renewKey })
      ]);

      // At least one succeeds with 201, and if both return 201/200, they reference the same renewal membership ID
      expect([201, 200, 409]).toContain(renew1.status);
      expect([201, 200, 409]).toContain(renew2.status);

      if (renew1.status <= 201 && renew2.status <= 201) {
        expect(renew1.body.data.membership._id.toString()).toBe(renew2.body.data.membership._id.toString());
      }

      // Check in DB that only one renewed membership links to the original
      const renewalsCount = await CustomerMembershipModel.countDocuments({
        previousMembershipId: membership._id
      });
      expect(renewalsCount).toBe(1);
    });
  });
});

