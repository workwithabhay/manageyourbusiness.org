import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { AttendanceModel } from '../../src/modules/attendance/attendance.model';
import { AttendanceQrModel } from '../../src/modules/attendance/attendanceQr.model';
import {
  AttendanceStatus,
  AttendanceMethod,
  LocationPolicy,
  AttendanceQrStatus
} from '../../src/shared/enums/attendance.enum';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';

const app = createApp();
const request = supertest(app);

describe('Integration: Attendance Lifecycle, QR Management & Staff Operations', () => {
  let context: any;
  let customerUser: any;
  let activePlan: any;
  let activeMembership: any;
  let branchCoords = { latitude: 28.6139, longitude: 77.209 }; // New Delhi

  beforeAll(async () => {
    // 1. Setup Tenant Context
    context = await TestFactory.createTenantContext({ tenantName: 'Apex Health & Fitness' });

    // 2. Configure Branch Geofence
    await BranchModel.findByIdAndUpdate(context.branch._id, {
      geofence: {
        latitude: branchCoords.latitude,
        longitude: branchCoords.longitude,
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        allowManualOverride: true,
        locationPolicy: LocationPolicy.STRICT
      }
    });

    // 3. Create Authenticated Customer User
    customerUser = await TestFactory.createCustomerUser(context.tenant._id, context.branch._id, {
      fullName: 'Vikram Malhotra',
      email: 'vikram.attendance@gmail.com'
    });

    // 4. Create Active Plan & Membership for Customer
    activePlan = await MembershipPlanModel.create({
      tenantId: context.tenant._id,
      name: 'All-Access Monthly',
      duration: 1,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 300000,
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    activeMembership = await CustomerMembershipModel.create({
      tenantId: context.tenant._id,
      customerId: customerUser.customer._id,
      branchId: context.branch._id,
      planId: activePlan._id,
      planSnapshot: {
        name: activePlan.name,
        duration: activePlan.duration,
        durationUnit: activePlan.durationUnit,
        price: activePlan.price,
        currency: activePlan.currency
      },
      membershipNumber: 'MEM-ATTEND-001',
      category: 'GENERAL',
      startDate: new Date(Date.now() - 24 * 60 * 60 * 1000), // Started yesterday
      endDate: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000), // Active for 29 days
      basePrice: 300000,
      currency: 'INR',
      status: CustomerMembershipStatus.ACTIVE,
      customCharges: [],
      totalAmount: 300000,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });
  });

  describe('1. Attendance QR Code Management', () => {
    let activeQrId: string;
    let rawQrToken: string;

    it('staff generates a new branch attendance QR code', async () => {
      const res = await request
        .post('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          branchId: context.branch._id.toString(),
          name: 'Main Front Turnstile'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.qr).toBeDefined();
      expect(res.body.data.qr.name).toBe('Main Front Turnstile');
      expect(res.body.data.qr.status).toBe(AttendanceQrStatus.ACTIVE);
      expect(res.body.data.qrToken).toBeDefined();
      expect(res.body.data.qrToken).toHaveLength(64);

      activeQrId = res.body.data.qr._id;
      rawQrToken = res.body.data.qrToken;
    });

    it('lists active QR configurations without exposing token secrets or hashes', async () => {
      const res = await request
        .get('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);

      const found = res.body.data.find((q: any) => q._id === activeQrId);
      expect(found).toBeDefined();
      expect(found.tokenHash).toBeUndefined(); // NEVER exposed
      expect(found.qrToken).toBeUndefined();
    });

    it('rotating a QR invalidates the previous token immediately', async () => {
      // Rotate
      const rotateRes = await request
        .post(`/api/v1/attendance/qr/${activeQrId}/rotate`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ name: 'Turnstile A (Rotated)' });

      expect(rotateRes.status).toBe(200);
      expect(rotateRes.body.data.qrToken).toBeDefined();
      expect(rotateRes.body.data.qrToken).not.toBe(rawQrToken);

      // Verify old QR is marked ROTATED
      const oldQr = await AttendanceQrModel.findById(activeQrId);
      expect(oldQr!.status).toBe(AttendanceQrStatus.ROTATED);

      // Attempting check-in with old rawQrToken should now be rejected
      const checkInRes = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: rawQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(checkInRes.status).toBe(400);
      expect(checkInRes.body.error.code).toBe('ATTENDANCE_QR_INACTIVE');

      // Update to new active QR token
      activeQrId = rotateRes.body.data.qr._id;
      rawQrToken = rotateRes.body.data.qrToken;
    });
  });

  describe('2. Customer Check-In & Check-Out Workflow', () => {
    let currentSessionId: string;
    let activeQrToken: string;

    beforeAll(async () => {
      // Ensure we have a fresh active QR token
      const qrRes = await request
        .post('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          branchId: context.branch._id.toString(),
          name: 'Front Gate Scanner'
        });
      activeQrToken = qrRes.body.data.qrToken;
    });

    it('customer checks in successfully with valid QR and coordinates inside geofence', async () => {
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 12
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe(AttendanceStatus.OPEN);
      expect(res.body.data.checkInMethod).toBe(AttendanceMethod.QR);
      expect(res.body.data.checkedInAt).toBeDefined();
      expect(res.body.data.attendanceDate).toBeDefined();
      expect(res.body.data.locationVerification.verified).toBe(true);

      currentSessionId = res.body.data._id;
    });

    it('blocks duplicate check-in when customer already has an open attendance session (409)', async () => {
      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 15
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ATTENDANCE_ALREADY_CHECKED_IN');
      expect(res.body.message).toContain('already has an active check-in session');
    });

    it('customer with open session at Branch A is blocked from check-in at Branch B (cross-branch concurrency rule)', async () => {
      const branch2 = await BranchModel.create({
        tenantId: context.tenant._id,
        name: 'South Extension Branch',
        isDefault: false,
        status: 'ACTIVE',
        geofence: {
          latitude: 28.57,
          longitude: 77.22,
          geofenceRadiusMeters: 200,
          maximumAllowedAccuracyMeters: 100,
          locationVerificationEnabled: true,
          locationPolicy: LocationPolicy.STRICT
        }
      });

      const qr2Res = await request
        .post('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({ branchId: branch2._id.toString(), name: 'Branch 2 Entry' });
      const qr2Token = qr2Res.body.data.qrToken;

      const res = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: qr2Token,
          latitude: 28.57,
          longitude: 77.22,
          accuracy: 10
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ATTENDANCE_ALREADY_CHECKED_IN');
      expect(res.body.message).toContain('already has an active check-in session');
    });

    it('reusing check-in idempotencyKey with a different customer rejects with 409 conflict (payload mismatch)', async () => {
      const otherCustomer = await TestFactory.createCustomerUser(context.tenant._id, context.branch._id, {
        fullName: 'Payload Mismatch User',
        email: 'payload.mismatch@gmail.com'
      });

      await CustomerMembershipModel.create({
        tenantId: context.tenant._id,
        customerId: otherCustomer.customer._id,
        branchId: context.branch._id,
        planId: activePlan._id,
        planSnapshot: {
          name: activePlan.name,
          duration: activePlan.duration,
          durationUnit: activePlan.durationUnit,
          price: activePlan.price,
          currency: activePlan.currency
        },
        membershipNumber: 'MEM-ATTEND-003',
        category: 'GENERAL',
        startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000),
        basePrice: 300000,
        currency: 'INR',
        status: CustomerMembershipStatus.ACTIVE,
        customCharges: [],
        totalAmount: 300000,
        createdBy: context.user._id,
        updatedBy: context.user._id
      });

      const mismatchIdemKey = `MISMATCH-KEY-${Date.now()}`;
      const res1 = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${otherCustomer.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10,
          idempotencyKey: mismatchIdemKey
        });
      expect(res1.status).toBe(201);

      // Now customerUser attempts to check in with the same key
      const res2 = await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10,
          idempotencyKey: mismatchIdemKey
        });

      expect(res2.status).toBe(409);
      expect(res2.body.message).toContain('Idempotency key was previously used with a different customer');

      // Clean up otherCustomer open session
      await request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${otherCustomer.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });
    });

    it('customer can view their current open session with real-time duration', async () => {
      const res = await request
        .get('/api/v1/attendance/my-current')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toBeDefined();
      expect(res.body.data._id).toBe(currentSessionId);
      expect(res.body.data.status).toBe(AttendanceStatus.OPEN);
      expect(typeof res.body.data.currentDurationSeconds).toBe('number');
      expect(res.body.data.currentDurationSeconds).toBeGreaterThanOrEqual(0);
    });

    it('customer checks out successfully, computing duration in seconds and closing session (with idempotencyKey)', async () => {
      const checkoutIdemKey = `CO-IDEM-${Date.now()}`;
      const res = await request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10,
          idempotencyKey: checkoutIdemKey
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe(AttendanceStatus.COMPLETED);
      expect(res.body.data.checkedOutAt).toBeDefined();
      expect(typeof res.body.data.durationSeconds).toBe('number');
      expect(res.body.data.durationSeconds).toBeGreaterThanOrEqual(0);
      expect(res.body.data.checkOutMethod).toBe(AttendanceMethod.QR);

      // Replay the exact same check-out request with identical idempotencyKey
      const replayRes = await request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10,
          idempotencyKey: checkoutIdemKey
        });

      expect(replayRes.status).toBe(200);
      expect(replayRes.body.data._id).toBe(res.body.data._id);
      expect(replayRes.body.data.status).toBe(AttendanceStatus.COMPLETED);
    });

    it('checking out when no session is open returns 404 ATTENDANCE_NO_OPEN_SESSION', async () => {
      const res = await request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ATTENDANCE_NO_OPEN_SESSION');
    });

    it('customer retrieves their historical attendance list', async () => {
      const res = await request
        .get('/api/v1/attendance/my-history')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      expect(res.body.meta.pagination).toBeDefined();
    });
  });

  describe('3. Staff Live Attendance, Reporting & History Views', () => {
    let secondCustomer: any;
    let activeQrToken: string;

    beforeAll(async () => {
      // Create a second customer and check them in so we have a live attendee
      secondCustomer = await TestFactory.createCustomerUser(context.tenant._id, context.branch._id, {
        fullName: 'Aanya Sharma',
        email: 'aanya.live@gmail.com'
      });

      // Active membership for second customer
      await CustomerMembershipModel.create({
        tenantId: context.tenant._id,
        customerId: secondCustomer.customer._id,
        branchId: context.branch._id,
        planId: activePlan._id,
        planSnapshot: {
          name: activePlan.name,
          duration: activePlan.duration,
          durationUnit: activePlan.durationUnit,
          price: activePlan.price,
          currency: activePlan.currency
        },
        membershipNumber: 'MEM-ATTEND-002',
        category: 'GENERAL',
        startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 29 * 24 * 60 * 60 * 1000),
        basePrice: 300000,
        currency: 'INR',
        status: CustomerMembershipStatus.ACTIVE,
        customCharges: [],
        totalAmount: 300000,
        createdBy: context.user._id,
        updatedBy: context.user._id
      });

      const qrRes = await request
        .post('/api/v1/attendance/qr')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          branchId: context.branch._id.toString(),
          name: 'Turnstile North'
        });
      activeQrToken = qrRes.body.data.qrToken;

      // Check-in second customer
      await request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${secondCustomer.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        });
    });

    it('staff views live attendance with currently inside count and duration so far', async () => {
      const res = await request
        .get('/api/v1/attendance/current')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data.currentlyInsideCount).toBeGreaterThanOrEqual(1);
      expect(res.body.data.branchBreakdown).toBeInstanceOf(Array);
      expect(res.body.data.customers).toBeInstanceOf(Array);

      const aanya = res.body.data.customers.find(
        (c: any) => c.customerId.fullName === 'Aanya Sharma'
      );
      expect(aanya).toBeDefined();
      expect(typeof aanya.currentDurationSeconds).toBe('number');
      expect(aanya.currentDurationSeconds).toBeGreaterThanOrEqual(0);
    });

    it('staff views overall attendance history with pagination and search filters', async () => {
      const res = await request
        .get('/api/v1/attendance')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .query({ page: 1, limit: 10 });

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThanOrEqual(2);
      expect(res.body.meta.pagination.total).toBeGreaterThanOrEqual(2);
    });

    it('staff retrieves customer-specific attendance logs', async () => {
      const res = await request
        .get(`/api/v1/customers/${secondCustomer.customer._id}/attendance`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBe(1);
      expect(res.body.data[0].status).toBe(AttendanceStatus.OPEN);
    });

    it('staff retrieves aggregation reports summary with check-in counts and average duration', async () => {
      const res = await request
        .get('/api/v1/attendance/reports/summary')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString());

      expect(res.status).toBe(200);
      expect(res.body.data.totalCheckIns).toBeGreaterThanOrEqual(2);
      expect(res.body.data.uniqueCustomers).toBeGreaterThanOrEqual(2);
      expect(res.body.data.currentlyInside).toBeGreaterThanOrEqual(1);
      expect(res.body.data.dailyBreakdown).toBeInstanceOf(Array);
      expect(res.body.data.branchBreakdown).toBeInstanceOf(Array);
    });
  });

  describe('4. Staff Manual Attendance Operations & Audit Integrity', () => {
    let manualSessionId: string;

    it('authorized staff creates a manual attendance entry with mandatory reason', async () => {
      const checkInTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(); // 2 hours ago

      const res = await request
        .post('/api/v1/attendance/manual')
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          customerId: customerUser.customer._id.toString(),
          branchId: context.branch._id.toString(),
          checkedInAt: checkInTime,
          reason: 'Customer forgot mobile phone at home; verified physical presence',
          overrideLocation: true
        });

      expect(res.status).toBe(201);
      expect(res.body.data.checkInMethod).toBe(AttendanceMethod.MANUAL);
      expect(res.body.data.status).toBe(AttendanceStatus.OPEN);
      expect(res.body.data.manualOverride).toBeDefined();
      expect(res.body.data.manualOverride.overrideType).toBe('STAFF_MANUAL_ENTRY');

      manualSessionId = res.body.data._id;
    });

    it('authorized staff manually closes an open session with reason', async () => {
      const res = await request
        .patch(`/api/v1/attendance/${manualSessionId}/manual-close`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          reason: 'Customer reported leaving without scanning checkout'
        });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(AttendanceStatus.MANUALLY_CLOSED);
      expect(res.body.data.checkOutMethod).toBe(AttendanceMethod.MANUAL);
      expect(res.body.data.durationSeconds).toBeGreaterThan(0);
    });

    it('authorized staff corrects attendance timestamps, preserving before-and-after audit history', async () => {
      const adjustedCheckIn = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(); // 3 hours ago
      const adjustedCheckOut = new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(); // 1 hour ago

      const res = await request
        .patch(`/api/v1/attendance/${manualSessionId}/correct`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          checkedInAt: adjustedCheckIn,
          checkedOutAt: adjustedCheckOut,
          reason: 'Corrected check-in time per CCTV review'
        });

      expect(res.status).toBe(200);
      expect(res.body.data.manualCorrection).toBeDefined();
      expect(res.body.data.manualCorrection.reason).toContain('CCTV review');
      expect(res.body.data.manualCorrection.previousValues).toBeDefined();
      // 2 hours duration: 7200 seconds
      expect(res.body.data.durationSeconds).toBe(7200);
    });

    it('voiding an attendance record transitions status to VOIDED and preserves audit record without hard deletion', async () => {
      const res = await request
        .post(`/api/v1/attendance/${manualSessionId}/void`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          reason: 'Duplicate erroneous manual entry identified'
        });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(AttendanceStatus.VOIDED);
      expect(res.body.data.voidDetails).toBeDefined();
      expect(res.body.data.voidDetails.reason).toContain('Duplicate erroneous');

      // Verify in database that record still exists
      const doc = await AttendanceModel.findById(manualSessionId);
      expect(doc).not.toBeNull();
      expect(doc!.status).toBe(AttendanceStatus.VOIDED);
    });
  });
});

