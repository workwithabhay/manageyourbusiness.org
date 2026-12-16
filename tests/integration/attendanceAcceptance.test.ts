import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { AttendanceModel } from '../../src/modules/attendance/attendance.model';
import { AuditLogModel } from '../../src/shared/audit/auditLog.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import {
  AttendanceStatus,
  LocationPolicy,
  LocationVerificationStatus,
  TenantAttendancePolicy
} from '../../src/shared/enums/attendance.enum';

const app = createApp();

describe('Feature 4 — Attendance, QR Validation, Geofence Config & Corrections Acceptance Tests', () => {
  let ctxA: Awaited<ReturnType<typeof TestFactory.createTenantContext>>;
  let ctxB: Awaited<ReturnType<typeof TestFactory.createTenantContext>>;
  let ownerHeadersA: Record<string, string>;
  let ownerHeadersB: Record<string, string>;
  let receptionistHeadersA: Record<string, string>;
  let customerA: Awaited<ReturnType<typeof TestFactory.createCustomerUser>>;
  let customerHeadersA: Record<string, string>;
  let secondBranchA: Awaited<ReturnType<typeof BranchModel.create>>;

  const branchCoords = { latitude: 28.6139, longitude: 77.209 };

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({
      email: 'att.owner.a@example.com',
      tenantName: 'Attendance Gym A'
    });
    ctxB = await TestFactory.createTenantContext({
      email: 'att.owner.b@example.com',
      tenantName: 'Attendance Library B'
    });

    await TenantModel.findByIdAndUpdate(ctxA.tenant._id, {
      attendancePolicy: TenantAttendancePolicy.ALLOW_ALL
    });
    await TenantModel.findByIdAndUpdate(ctxB.tenant._id, {
      attendancePolicy: TenantAttendancePolicy.ALLOW_ALL
    });

    ownerHeadersA = { Authorization: `Bearer ${ctxA.accessToken}` };
    ownerHeadersB = { Authorization: `Bearer ${ctxB.accessToken}` };

    const receptionist = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);
    receptionistHeadersA = { Authorization: `Bearer ${receptionist.accessToken}` };

    await BranchModel.findByIdAndUpdate(ctxA.branch._id, {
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

    secondBranchA = await BranchModel.create({
      tenantId: ctxA.tenant._id,
      name: 'South Annex',
      isDefault: false,
      status: 'ACTIVE',
      geofence: {
        latitude: 28.5355,
        longitude: 77.391,
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        allowManualOverride: true,
        locationPolicy: LocationPolicy.STRICT
      }
    });

    customerA = await TestFactory.createCustomerUser(ctxA.tenant._id, ctxA.branch._id, {
      fullName: 'Vikramjeet Singh',
      email: 'vikram.att@example.com',
      phone: '9876543210'
    });
    customerHeadersA = { Authorization: `Bearer ${customerA.accessToken}` };
  });

  it('lists branches and updates branch geofence with RBAC, validation, tenant isolation, and audit trail', async () => {
    const listRes = await request(app).get('/api/v1/branches').set(ownerHeadersA);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.length).toBe(2);

    // Receptionist cannot update geofence
    const forbiddenRes = await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(receptionistHeadersA)
      .send({ locationPolicy: LocationPolicy.LENIENT });
    expect(forbiddenRes.status).toBe(403);

    // Cross-tenant branch update is rejected
    const crossTenantRes = await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(ownerHeadersB)
      .send({ locationPolicy: LocationPolicy.LENIENT });
    expect(crossTenantRes.status).toBe(404);

    // Owner updates geofence
    const updateRes = await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(ownerHeadersA)
      .send({
        geofenceRadiusMeters: 250,
        maximumAllowedAccuracyMeters: 120,
        locationPolicy: LocationPolicy.LENIENT
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.geofence.geofenceRadiusMeters).toBe(250);
    expect(updateRes.body.data.geofence.locationPolicy).toBe(LocationPolicy.LENIENT);

    const audit = await AuditLogModel.findOne({
      tenantId: ctxA.tenant._id,
      action: 'BRANCH_GEOFENCE_UPDATED',
      resourceId: ctxA.branch._id.toString()
    });
    expect(audit).toBeTruthy();
  });

  it('validates QR tokens safely and rejects rotated, deactivated, and cross-tenant tokens', async () => {
    const qrRes = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersA)
      .send({ branchId: ctxA.branch._id.toString(), name: 'Main Gate' });
    expect(qrRes.status).toBe(201);
    const { qr, qrToken } = qrRes.body.data;
    expect(qr.tokenHash).toBeUndefined();

    // Valid token returns branch metadata
    const validRes = await request(app)
      .post('/api/v1/attendance/qr/validate')
      .set(customerHeadersA)
      .send({ qrToken });
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.valid).toBe(true);
    expect(validRes.body.data.branch._id).toBe(ctxA.branch._id.toString());
    expect(validRes.body.data.branch.coordinatesConfigured).toBe(true);

    // Cross-tenant token validation fails with 403
    const crossRes = await request(app)
      .post('/api/v1/attendance/qr/validate')
      .set(ownerHeadersB)
      .send({ qrToken });
    expect(crossRes.status).toBe(403);

    // Rotate QR invalidates old token
    const rotateRes = await request(app)
      .post(`/api/v1/attendance/qr/${qr._id}/rotate`)
      .set(ownerHeadersA)
      .send({});
    expect(rotateRes.status).toBe(200);
    const newToken = rotateRes.body.data.qrToken;

    const oldValidateRes = await request(app)
      .post('/api/v1/attendance/qr/validate')
      .set(customerHeadersA)
      .send({ qrToken });
    expect(oldValidateRes.status).toBe(400);

    // Deactivate new QR invalidates it too
    const deactRes = await request(app)
      .post(`/api/v1/attendance/qr/${rotateRes.body.data.qr._id}/deactivate`)
      .set(ownerHeadersA);
    expect(deactRes.status).toBe(200);

    const deactValidateRes = await request(app)
      .post('/api/v1/attendance/qr/validate')
      .set(customerHeadersA)
      .send({ qrToken: newToken });
    expect(deactValidateRes.status).toBe(400);
  });

  it('enforces STRICT vs LENIENT/DISABLED GPS, blocks cross-branch check-out, supports search, and preserves correctionHistory', async () => {
    // Ensure branch 1 starts in STRICT mode
    await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(ownerHeadersA)
      .send({ locationPolicy: LocationPolicy.STRICT });

    const qrBranch1Res = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersA)
      .send({ branchId: ctxA.branch._id.toString(), name: 'Main Gate' });
    const qrBranch1Token = qrBranch1Res.body.data.qrToken;

    const qrBranch2Res = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersA)
      .send({ branchId: secondBranchA._id.toString(), name: 'South Annex Gate' });
    const qrBranch2Token = qrBranch2Res.body.data.qrToken;

    // 1. STRICT policy rejects missing coordinates
    const strictMissingRes = await request(app)
      .post('/api/v1/attendance/check-in')
      .set(customerHeadersA)
      .send({ qrToken: qrBranch1Token });
    expect(strictMissingRes.status).toBe(400);

    // 2. Switch branch 1 to LENIENT -> allows check-in without GPS and marks SKIPPED
    await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(ownerHeadersA)
      .send({ locationPolicy: LocationPolicy.LENIENT });

    const lenientCheckInRes = await request(app)
      .post('/api/v1/attendance/check-in')
      .set(customerHeadersA)
      .send({ qrToken: qrBranch1Token, idempotencyKey: 'lenient-ci-1' });
    expect(lenientCheckInRes.status).toBe(201);
    expect(lenientCheckInRes.body.data.locationVerification.status).toBe(LocationVerificationStatus.SKIPPED);
    const attendanceId = lenientCheckInRes.body.data._id;

    // 3. Cross-branch check-out via Branch 2 QR is rejected
    const wrongBranchOutRes = await request(app)
      .post('/api/v1/attendance/check-out')
      .set(customerHeadersA)
      .send({
        qrToken: qrBranch2Token,
        latitude: 28.5355,
        longitude: 77.391,
        accuracy: 10
      });
    expect(wrongBranchOutRes.status).toBe(400);

    // 4. Same-branch check-out succeeds
    const checkOutRes = await request(app)
      .post('/api/v1/attendance/check-out')
      .set(customerHeadersA)
      .send({ qrToken: qrBranch1Token, idempotencyKey: 'lenient-co-1' });
    expect(checkOutRes.status).toBe(200);
    expect(checkOutRes.body.data.status).toBe(AttendanceStatus.COMPLETED);

    // 5. Server-side search finds customer by name or phone
    const searchRes = await request(app)
      .get('/api/v1/attendance')
      .set(ownerHeadersA)
      .query({ search: 'Vikramjeet' });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.length).toBe(1);
    expect(searchRes.body.data[0]._id).toBe(attendanceId);

    // 6. Multiple manual corrections append to immutable correctionHistory[]
    const t1In = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
    const t1Out = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const corr1 = await request(app)
      .patch(`/api/v1/attendance/${attendanceId}/correct`)
      .set(ownerHeadersA)
      .send({ checkedInAt: t1In, checkedOutAt: t1Out, reason: 'First correction' });
    expect(corr1.status).toBe(200);

    const t2Out = new Date(Date.now() - 1 * 3600 * 1000).toISOString();
    const corr2 = await request(app)
      .patch(`/api/v1/attendance/${attendanceId}/correct`)
      .set(ownerHeadersA)
      .send({ checkedOutAt: t2Out, reason: 'Second correction' });
    expect(corr2.status).toBe(200);

    const updatedDoc = await AttendanceModel.findById(attendanceId);
    expect(updatedDoc?.correctionHistory?.length).toBe(2);
    expect(updatedDoc?.correctionHistory?.[0].reason).toBe('First correction');
    expect(updatedDoc?.correctionHistory?.[1].reason).toBe('Second correction');

    // 7. Invalid timestamp correction (checkedOutAt < checkedInAt) rejected
    const badCorr = await request(app)
      .patch(`/api/v1/attendance/${attendanceId}/correct`)
      .set(ownerHeadersA)
      .send({
        checkedInAt: new Date().toISOString(),
        checkedOutAt: new Date(Date.now() - 3600 * 1000).toISOString(),
        reason: 'Invalid range'
      });
    expect(badCorr.status).toBe(400);
  });
});
