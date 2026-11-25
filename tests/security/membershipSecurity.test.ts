import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { InvoiceLineItemType, InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

describe('Security: RBAC, Multi-Tenant Boundaries & Price Tampering Guard', () => {
  let contextA: any;
  let contextB: any;
  let receptionistStaff: any;
  let accountantStaff: any;
  let customerA: any;
  let planA: any;
  let invoiceA: any;

  beforeAll(async () => {
    contextA = await TestFactory.createTenantContext({ tenantName: 'Security Gym A' });
    contextB = await TestFactory.createTenantContext({ tenantName: 'Security Gym B' });

    receptionistStaff = await TestFactory.createStaffUser(contextA.tenant._id, TenantRole.RECEPTIONIST);
    accountantStaff = await TestFactory.createStaffUser(contextA.tenant._id, TenantRole.ACCOUNTANT);

    customerA = await CustomerModel.create({
      tenantId: contextA.tenant._id,
      branchId: contextA.branch._id,
      customerCode: 'CUST-SEC-01',
      firstName: 'Vikram',
      lastName: 'Seth',
      fullName: 'Vikram Seth',
      phone: '9811223344',
      normalizedPhone: '9811223344',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    planA = await MembershipPlanModel.create({
      tenantId: contextA.tenant._id,
      name: 'Standard 1-Month',
      duration: 1,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 250000, // 2500 INR
      status: PlanStatus.ACTIVE,
      createdBy: contextA.user._id,
      updatedBy: contextA.user._id
    });

    invoiceA = await InvoiceModel.create({
      tenantId: contextA.tenant._id,
      invoiceNumber: 'INV-2026-000099',
      customerId: customerA._id,
      issueDate: new Date(),
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      businessSnapshot: { name: contextA.tenant.name, category: contextA.tenant.category },
      customerSnapshot: { customerCode: customerA.customerCode, fullName: customerA.fullName, phone: customerA.phone },
      lineItems: [
        {
          description: 'Standard 1-Month Plan',
          type: InvoiceLineItemType.PLAN,
          quantity: 1,
          unitPrice: 250000,
          totalPrice: 250000,
          currency: 'INR'
        }
      ],
      subtotal: 250000,
      totalAmount: 250000,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: contextA.user._id,
      updatedBy: contextA.user._id
    });
  });

  describe('Role-Based Access Control (RBAC)', () => {
    it('RECEPTIONIST cannot create membership plans (Forbidden 403)', async () => {
      const res = await request
        .post('/api/v1/membership-plans')
        .set('Authorization', `Bearer ${receptionistStaff.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          name: 'Unauthorized Plan',
          duration: 1,
          durationUnit: PlanDurationUnit.MONTHS,
          price: 100000
        });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ErrorCodes.AUTH_FORBIDDEN);
    });

    it('RECEPTIONIST cannot void invoices (Forbidden 403)', async () => {
      const res = await request
        .post(`/api/v1/invoices/${invoiceA._id}/void`)
        .set('Authorization', `Bearer ${receptionistStaff.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({ reason: 'Receptionist void attempt' });

      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.error.code).toBe(ErrorCodes.AUTH_FORBIDDEN);
    });

    it('ACCOUNTANT can void invoices (Allowed 200)', async () => {
      const res = await request
        .post(`/api/v1/invoices/${invoiceA._id}/void`)
        .set('Authorization', `Bearer ${accountantStaff.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({ reason: 'Billing correction by accountant' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(InvoiceStatus.VOID);
    });

    it('RECEPTIONIST can create customer memberships and view invoices', async () => {
      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${receptionistStaff.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          customerId: customerA._id.toString(),
          planId: planA._id.toString(),
          branchId: contextA.branch._id.toString()
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.membership).toBeDefined();

      // Can also view invoices
      const invoiceListRes = await request
        .get('/api/v1/invoices')
        .set('Authorization', `Bearer ${receptionistStaff.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString());

      expect(invoiceListRes.status).toBe(200);
    });
  });

  describe('Multi-Tenant Boundary Enforcement', () => {
    it('Tenant B cannot view Tenant A membership list', async () => {
      const res = await request
        .get('/api/v1/memberships')
        .set('Authorization', `Bearer ${contextB.accessToken}`)
        .set('x-tenant-id', contextB.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0); // Only sees own memberships
    });

    it('Tenant B cannot renew Tenant A membership (404 Not Found)', async () => {
      const membershipA = await CustomerMembershipModel.findOne({ tenantId: contextA.tenant._id });

      const res = await request
        .post(`/api/v1/memberships/${membershipA!._id}/renew`)
        .set('Authorization', `Bearer ${contextB.accessToken}`)
        .set('x-tenant-id', contextB.tenant._id.toString())
        .send({});

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe(ErrorCodes.MEMBERSHIP_NOT_FOUND);
    });
  });

  describe('Authoritative Pricing & Price Tampering Prevention', () => {
    it('ignores client-sent totalAmount and enforces server-calculated price', async () => {
      const freshCustomer = await CustomerModel.create({
        tenantId: contextA.tenant._id,
        branchId: contextA.branch._id,
        customerCode: 'CUST-SEC-02',
        firstName: 'Ananya',
        fullName: 'Ananya Panday',
        phone: '9899112244',
        normalizedPhone: '9899112244',
        countryCallingCode: '+91',
        status: 'ACTIVE',
        registrationSource: 'MANUAL',
        registeredAt: new Date()
      });

      // Attempt to tamper with price by sending totalAmount = 100 paise (1 INR)
      const res = await request
        .post('/api/v1/memberships')
        .set('Authorization', `Bearer ${contextA.accessToken}`)
        .set('x-tenant-id', contextA.tenant._id.toString())
        .send({
          customerId: freshCustomer._id.toString(),
          planId: planA._id.toString(),
          branchId: contextA.branch._id.toString(),
          totalAmount: 100 // Client tampering attempt!
        });

      expect(res.status).toBe(201);
      // Backend must authoritatively calculate from plan price (250000 paise)
      expect(res.body.data.membership.totalAmount).toBe(250000);
      expect(res.body.data.invoice.totalAmount).toBe(250000);
    });
  });
});

