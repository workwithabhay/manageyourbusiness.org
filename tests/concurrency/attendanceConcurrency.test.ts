import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { AttendanceModel } from '../../src/modules/attendance/attendance.model';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';
import { AttendanceStatus } from '../../src/shared/enums/attendance.enum';

const app = createApp();
const request = supertest(app);

describe('Concurrency: High-Throughput Check-In, Check-Out & Idempotency Collisions', () => {
  let context: any;
  let customerUser: any;
  let activePlan: any;
  let activeQrToken: string;
  const branchCoords = { latitude: 28.6139, longitude: 77.209 };

  beforeAll(async () => {
    // 1. Setup Tenant & Branch Geofence
    context = await TestFactory.createTenantContext({ tenantName: 'Concurrent Sports Club' });

    await BranchModel.findByIdAndUpdate(context.branch._id, {
      geofence: {
        latitude: branchCoords.latitude,
        longitude: branchCoords.longitude,
        geofenceRadiusMeters: 200,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true
      }
    });

    // 2. Sync Indexes to ensure partial unique indexes are active
    await AttendanceModel.syncIndexes();

    // 3. Create Authenticated Customer User
    customerUser = await TestFactory.createCustomerUser(context.tenant._id, context.branch._id, {
      fullName: 'Concurrent Customer',
      email: 'concurrent.attendance@gmail.com'
    });

    // 4. Create Active Plan & Membership
    activePlan = await MembershipPlanModel.create({
      tenantId: context.tenant._id,
      name: 'Unlimited Pass',
      duration: 1,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 250000,
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    await CustomerMembershipModel.create({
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
      membershipNumber: 'MEM-CONC-001',
      category: 'GENERAL',
      startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      basePrice: 250000,
      currency: 'INR',
      status: CustomerMembershipStatus.ACTIVE,
      customCharges: [],
      totalAmount: 250000,
      createdBy: context.user._id,
      updatedBy: context.user._id
    });

    // 5. Generate Branch QR Code
    const qrRes = await request
      .post('/api/v1/attendance/qr')
      .set('Authorization', `Bearer ${context.accessToken}`)
      .set('x-tenant-id', context.tenant._id.toString())
      .send({ branchId: context.branch._id.toString(), name: 'Main Gate' });
    activeQrToken = qrRes.body.data.qrToken;
  });

  it('10 simultaneous check-ins for the same customer creates exactly ONE open session', async () => {
    const promises = Array.from({ length: 10 }).map(() =>
      request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        })
    );

    const responses = await Promise.all(promises);

    const successCount = responses.filter((r) => r.status === 201).length;
    const conflictCount = responses.filter((r) => r.status === 409).length;

    // Exactly 1 check-in must succeed, exactly 9 must be safely rejected via conflict
    expect(successCount).toBe(1);
    expect(conflictCount).toBe(9);

    // Verify database state: exactly ONE open session exists
    const openSessions = await AttendanceModel.find({
      tenantId: context.tenant._id,
      customerId: customerUser.customer._id,
      status: AttendanceStatus.OPEN
    });

    expect(openSessions).toHaveLength(1);
  });

  it('10 simultaneous check-outs for the same session closes it exactly ONCE', async () => {
    const promises = Array.from({ length: 10 }).map(() =>
      request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        })
    );

    const responses = await Promise.all(promises);

    const successCount = responses.filter((r) => r.status === 200).length;
    const errorCount = responses.filter((r) => r.status === 404 || r.status === 409).length;

    // Exactly 1 check-out must succeed, exactly 9 must be rejected (already closed / no open session)
    expect(successCount).toBe(1);
    expect(errorCount).toBe(9);

    // Verify database state: 0 open sessions, exactly 1 completed session
    const openSessions = await AttendanceModel.find({
      tenantId: context.tenant._id,
      customerId: customerUser.customer._id,
      status: AttendanceStatus.OPEN
    });
    expect(openSessions).toHaveLength(0);

    const completedSessions = await AttendanceModel.find({
      tenantId: context.tenant._id,
      customerId: customerUser.customer._id,
      status: AttendanceStatus.COMPLETED
    });
    expect(completedSessions).toHaveLength(1);
  });

  it('5 parallel check-ins with identical idempotencyKey return the same session without duplicates', async () => {
    // Customer checks out was done, now do 5 concurrent check-ins with same idempotency key
    const idempotencyKey = `IDEM-ATTEND-${Date.now()}`;

    const promises = Array.from({ length: 5 }).map(() =>
      request
        .post('/api/v1/attendance/check-in')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10,
          idempotencyKey
        })
    );

    const responses = await Promise.all(promises);

    // All 5 requests must successfully return 201 with the exact same attendance session ID
    for (const res of responses) {
      expect(res.status).toBe(201);
    }

    const sessionIds = new Set(responses.map((r) => r.body.data._id));
    expect(sessionIds.size).toBe(1);

    // Verify in database: exactly ONE record exists for this idempotencyKey
    const count = await AttendanceModel.countDocuments({
      tenantId: context.tenant._id,
      idempotencyKey
    });
    expect(count).toBe(1);
  });

  it('concurrent customer check-out and staff manual-close produces one valid closed state', async () => {
    // Current customer has an open session from previous test.
    // Let customer checkout and staff manual-close race simultaneously:
    const openSession = await AttendanceModel.findOne({
      tenantId: context.tenant._id,
      customerId: customerUser.customer._id,
      status: AttendanceStatus.OPEN
    });
    expect(openSession).not.toBeNull();

    const [customerRes, staffRes] = await Promise.all([
      // Customer check-out
      request
        .post('/api/v1/attendance/check-out')
        .set('Authorization', `Bearer ${customerUser.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          qrToken: activeQrToken,
          latitude: branchCoords.latitude,
          longitude: branchCoords.longitude,
          accuracy: 10
        }),
      // Staff manual close
      request
        .patch(`/api/v1/attendance/${openSession!._id}/manual-close`)
        .set('Authorization', `Bearer ${context.accessToken}`)
        .set('x-tenant-id', context.tenant._id.toString())
        .send({
          reason: 'Staff closing session during shift change'
        })
    ]);

    const statuses = [customerRes.status, staffRes.status];
    // One must succeed (200), and the other must be rejected (400 or 409 or 404)
    expect(statuses).toContain(200);

    // Verify final database state is closed (COMPLETED or MANUALLY_CLOSED)
    const finalSession = await AttendanceModel.findById(openSession!._id);
    expect([AttendanceStatus.COMPLETED, AttendanceStatus.MANUALLY_CLOSED]).toContain(
      finalSession!.status
    );
    expect(finalSession!.checkedOutAt).toBeDefined();
    expect(finalSession!.durationSeconds).toBeGreaterThanOrEqual(0);
  });
});

