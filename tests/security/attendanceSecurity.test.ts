import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';
import { TenantStatus } from '../../src/shared/enums/tenantStatus.enum';
import { SubscriptionStatus } from '../../src/shared/enums/subscriptionStatus.enum';
import { LocationPolicy } from '../../src/shared/enums/attendance.enum';

const app = createApp();
const request = supertest(app);

describe('Security: Attendance Identity Isolation, Geofence Enforcement & Membership Status Gating', () => {
  let tenantA: any;
  let tenantB: any;
  let customerA: any;
  let customerB: any;
  let qrTokenA: string;
  let qrTokenB: string;
  let planA: any;
  let receptionistUser: any;
  let trainerUser: any;
  const branchCoords = { latitude: 28.6139, longitude: 77.209 };

  beforeAll(async () => {
    // 1. Setup Tenant A and Tenant B
    tenantA = await TestFactory.createTenantContext({ tenantName: 'Tenant Alpha Fitness' });
    tenantB = await TestFactory.createTenantContext({ tenantName: 'Tenant Beta Gym' });

    // 2. Configure Geofence on Branches
    await BranchModel.findByIdAndUpdate(tenantA.branch._id, {
      geofence: {
        latitude: branchCoords.latitude,
        longitude: branchCoords.longitude,
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        locationPolicy: LocationPolicy.STRICT
      }
    });

    await BranchModel.findByIdAndUpdate(tenantB.branch._id, {
      geofence: {
        latitude: branchCoords.latitude,
        longitude: branchCoords.longitude,
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        locationPolicy: LocationPolicy.STRICT
      }
    });

    // 3. Create Customers in Tenant A and Tenant B
    customerA = await TestFactory.createCustomerUser(tenantA.tenant._id, tenantA.branch._id, {
      fullName: 'Alice Customer',
      email: 'alice.tenantA@gmail.com'
    });

    customerB = await TestFactory.createCustomerUser(tenantB.tenant._id, tenantB.branch._id, {
      fullName: 'Bob Customer',
      email: 'bob.tenantB@gmail.com'
    });

    // 4. Create Staff in Tenant A
    receptionistUser = await TestFactory.createStaffUser(tenantA.tenant._id, TenantRole.RECEPTIONIST);
    trainerUser = await TestFactory.createStaffUser(tenantA.tenant._id, TenantRole.TRAINER);

    // 5. Active Plan in Tenant A
    planA = await MembershipPlanModel.create({
      tenantId: tenantA.tenant._id,
      name: 'Alpha Plan',
      duration: 1,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 200000,
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      createdBy: tenantA.user._id,
      updatedBy: tenantA.user._id
    });

    // 6. Generate QRs for Tenant A and Tenant B
    const qrResA = await request
      .post('/api/v1/attendance/qr')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .set('x-tenant-id', tenantA.tenant._id.toString())
      .send({ branchId: tenantA.branch._id.toString(), name: 'Front A' });
    qrTokenA = qrResA.body.data.qrToken;

    const qrResB = await request
      .post('/api/v1/attendance/qr')
      .set('Authorization', `Bearer ${tenantB.accessToken}`)
      .set('x-tenant-id', tenantB.tenant._id.toString())
      .send({ branchId: tenantB.branch._id.toString(), name: 'Front B' });
    qrTokenB = qrResB.body.data.qrToken;
  });

  describe('1. Customer Identity Isolation & Cross-Customer Impersonation', () => {
    it('customer cannot check in on behalf of another customer (403 ATTENDANCE_CROSS_CUSTOMER_FORBIDDEN)', async () => {
      // Create active membership for customerA
      await CustomerMembershipModel.create({
        tenantId: tenantA.tenant._id,
        customerId: customerA.customer._id,
        branchId: tenantA.branch._id,
        planId: planA._id,
        planSnapshot: {
          name: planA.name,
          duration: planA.duration,
          durationUnit: planA.durationUnit,
          price: planA.price,
          currency: planA.currency
        },
        membershipNumber: 'MEM-SEC-001',
        category: 'GENERAL',
        startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        basePrice: 200000,
        currency: 'INR',
        status: CustomerMembershipStatus.ACTIVE,
        customCharges: [],
        totalAmount: 200000,
        createdBy: tenantA.user._id,
        updatedBy: tenantA.user._id
      });

      // Second customer in Tenant A
      const otherCustomer = await TestFactory.createCustomerUser(
        tenantA.tenant._id,
        tenantA.branch._id,
        {
          fullName: 'Dave Victim',
          email: 'dave.victim@gmail.com'
        }
      );

      // Alice attempts to check in passing Dave's customerId
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          customerId: otherCustomer.customer._id.toString(),
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ATTENDANCE_CROSS_CUSTOMER_FORBIDDEN');
    });
  });

  describe('2. Multi-Tenant Cross-Access Isolation', () => {
    it('customer in Tenant A cannot scan or check in using Tenant B QR code (403)', async () => {
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenB, // Scanned QR from Tenant B
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CROSS_TENANT_ACCESS_DENIED');
    });

    it('Tenant A staff cannot view or query Tenant B attendance records', async () => {
      const res = await request
        .get('/api/v1/attendance')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .query({ branchId: tenantB.branch._id.toString() });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([]); // Completely empty, no leakage
    });
  });

  describe('3. Role-Based Permissions & Staff Operations Enforcement', () => {
    it('RECEPTIONIST role cannot rotate QR codes (403 AUTH_FORBIDDEN)', async () => {
      // Find a QR in Tenant A
      const qrRes = await request
        .get('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString());

      const qrId = qrRes.body.data[0]._id;

      const res = await request
        .post(`/api/v1/attendance/qr/${qrId}/rotate`)
        .set('Authorization', `Bearer ${receptionistUser.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({});

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTH_FORBIDDEN');
    });

    it('TRAINER role cannot void an attendance record (403 AUTH_FORBIDDEN)', async () => {
      const res = await request
        .post('/api/v1/attendance/6b0709589d99f1748d151a35/void')
        .set('Authorization', `Bearer ${trainerUser.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({ reason: 'Unauthorized void attempt' });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('AUTH_FORBIDDEN');
    });
  });

  describe('4. Geolocation & Geofence Enforcement', () => {
    it('rejects check-in coordinates outside branch geofence (400 OUTSIDE_GEOFENCE)', async () => {
      // 5km away (latitude offset ~ 0.05)
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude + 0.05,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('OUTSIDE_GEOFENCE');
      expect(res.body.message).toContain('exceeding the allowed geofence');
    });

    it('rejects invalid coordinates with out-of-range values (400 INVALID_LOCATION_COORDINATES)', async () => {
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: 95.0, // Invalid: must be <= 90
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('Latitude must be between -90 and 90');
    });
  });

  describe('5. Membership Status & Eligibility Gating', () => {
    let testCustomer: any;

    beforeAll(async () => {
      testCustomer = await TestFactory.createCustomerUser(tenantA.tenant._id, tenantA.branch._id, {
        fullName: 'Status Gate Customer',
        email: 'status.gate@gmail.com'
      });
    });

    it('SCHEDULED membership denies check-in (403 ATTENDANCE_MEMBERSHIP_SCHEDULED)', async () => {
      await CustomerMembershipModel.create({
        tenantId: tenantA.tenant._id,
        customerId: testCustomer.customer._id,
        branchId: tenantA.branch._id,
        planId: planA._id,
        planSnapshot: {
          name: 'Future Pass',
          duration: 1,
          durationUnit: PlanDurationUnit.MONTHS,
          price: 200000,
          currency: 'INR'
        },
        membershipNumber: 'MEM-SCHED-01',
        category: 'GENERAL',
        startDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // In 7 days
        endDate: new Date(Date.now() + 37 * 24 * 60 * 60 * 1000),
        basePrice: 200000,
        currency: 'INR',
        status: CustomerMembershipStatus.SCHEDULED,
        customCharges: [],
        totalAmount: 200000,
        createdBy: tenantA.user._id,
        updatedBy: tenantA.user._id
      });

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${testCustomer.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ATTENDANCE_MEMBERSHIP_SCHEDULED');
      expect(res.body.message).toContain('not started yet');
    });

    it('EXPIRED membership denies check-in (403 ATTENDANCE_MEMBERSHIP_EXPIRED)', async () => {
      // Transition membership to EXPIRED
      await CustomerMembershipModel.updateMany(
        { customerId: testCustomer.customer._id },
        { $set: { status: CustomerMembershipStatus.EXPIRED } }
      );

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${testCustomer.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ATTENDANCE_MEMBERSHIP_EXPIRED');
    });

    it('ON_HOLD membership denies check-in (403 ATTENDANCE_MEMBERSHIP_ON_HOLD)', async () => {
      await CustomerMembershipModel.updateMany(
        { customerId: testCustomer.customer._id },
        { $set: { status: CustomerMembershipStatus.ON_HOLD } }
      );

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${testCustomer.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ATTENDANCE_MEMBERSHIP_ON_HOLD');
    });
  });

  describe('6. Platform Gateway Guards', () => {
    it('suspended business blocks attendance check-in (403 TENANT_SUSPENDED)', async () => {
      // Suspend Tenant A
      await TenantModel.findByIdAndUpdate(tenantA.tenant._id, {
        status: TenantStatus.SUSPENDED,
        suspension: { isSuspended: true, reason: 'Non-payment' }
      });

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TENANT_SUSPENDED');

      // Reactivate Tenant A
      await TenantModel.findByIdAndUpdate(tenantA.tenant._id, {
        status: TenantStatus.ACTIVE,
        suspension: { isSuspended: false }
      });
    });

    it('expired SaaS subscription blocks attendance check-in (403 SUBSCRIPTION_EXPIRED)', async () => {
      // Expire subscription
      await SaasSubscriptionModel.findOneAndUpdate(
        { tenantId: tenantA.tenant._id },
        {
          $set: {
            status: SubscriptionStatus.EXPIRED,
            endDate: new Date(Date.now() - 24 * 60 * 60 * 1000)
          }
        }
      );

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerA.accessToken}`)
        .set('x-tenant-id', tenantA.tenant._id.toString())
        .send({
          qrToken: qrTokenA,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('SUBSCRIPTION_EXPIRED');

      // Restore subscription
      await SaasSubscriptionModel.findOneAndUpdate(
        { tenantId: tenantA.tenant._id },
        {
          $set: {
            status: SubscriptionStatus.ACTIVE,
            endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
          }
        }
      );
    });
  });
});
