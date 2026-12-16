import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { CustomerDeviceModel } from '../../src/modules/attendance/customerDevice.model';
import { AttendanceQrModel } from '../../src/modules/attendance/attendanceQr.model';
import { AuditLogModel } from '../../src/shared/audit/auditLog.model';
import { EmailService } from '../../src/integrations/email/email.service';
import { MockEmailProvider } from '../../src/integrations/email/mock.provider';
import {
  AttendanceStatus,
  LocationPolicy,
  LocationVerificationStatus,
  TenantAttendancePolicy
} from '../../src/shared/enums/attendance.enum';

const app = createApp();

function extractLatestOtp(email: string): string {
  const provider = EmailService.getProvider() as MockEmailProvider;
  const matching = provider.sentEmails.filter((m) => m.to.toLowerCase().trim() === email.toLowerCase().trim());
  const latest = matching[matching.length - 1];
  const match = latest.text.match(/\b(\d{6})\b/);
  if (!match) throw new Error('OTP not found in mock email');
  return match[1];
}

function extractCookie(res: request.Response, name: string): string {
  const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;
  if (!cookies) return '';
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  return match ? match.split(';')[0] : '';
}

describe('Feature 4 — Passwordless Customer Device Attendance Integration & Security Tests', () => {
  let ctxA: Awaited<ReturnType<typeof TestFactory.createTenantContext>>;
  let ctxB: Awaited<ReturnType<typeof TestFactory.createTenantContext>>;
  let ownerHeadersA: Record<string, string>;
  let ownerHeadersB: Record<string, string>;
  let branch2A: Awaited<ReturnType<typeof BranchModel.create>>;
  let qrTokenA1: string;
  let qrIdA1: string;
  let qrTokenA2: string;
  let qrTokenB: string;
  const customerEmail = 'device.customer@example.com';
  let customerIdA: string;

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'Device Gym A' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'Device Gym B' });

    await TenantModel.findByIdAndUpdate(ctxA.tenant._id, {
      attendancePolicy: TenantAttendancePolicy.ALLOW_ALL
    });
    await TenantModel.findByIdAndUpdate(ctxB.tenant._id, {
      attendancePolicy: TenantAttendancePolicy.ALLOW_ALL
    });

    ownerHeadersA = { Authorization: `Bearer ${ctxA.accessToken}` };
    ownerHeadersB = { Authorization: `Bearer ${ctxB.accessToken}` };

    await BranchModel.findByIdAndUpdate(ctxA.branch._id, {
      geofence: {
        latitude: 28.6139,
        longitude: 77.209,
        geofenceRadiusMeters: 150,
        maximumAllowedAccuracyMeters: 100,
        locationVerificationEnabled: true,
        allowManualOverride: true,
        locationPolicy: LocationPolicy.STRICT
      }
    });

    branch2A = await BranchModel.create({
      tenantId: ctxA.tenant._id,
      name: 'Device Gym A - Branch 2',
      isDefault: false,
      status: 'ACTIVE',
      geofence: { locationPolicy: LocationPolicy.DISABLED, locationVerificationEnabled: false }
    });

    const cust = await TestFactory.createCustomerUser(ctxA.tenant._id, ctxA.branch._id, {
      fullName: 'Rohan Kapoor',
      email: customerEmail,
      phone: '9876501234'
    });
    customerIdA = cust.customer._id.toString();

    const qr1 = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersA)
      .send({ branchId: ctxA.branch._id.toString(), name: 'Reception Desk', mode: 'PRINTED' });
    qrTokenA1 = qr1.body.data.qrToken;
    qrIdA1 = qr1.body.data.qr._id;

    const qr2 = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersA)
      .send({ branchId: branch2A._id.toString(), name: 'Branch 2 Desk' });
    qrTokenA2 = qr2.body.data.qrToken;

    const qrB = await request(app)
      .post('/api/v1/attendance/qr')
      .set(ownerHeadersB)
      .send({ branchId: ctxB.branch._id.toString(), name: 'Tenant B Desk' });
    qrTokenB = qrB.body.data.qrToken;
  });

  it('enrolls device via one-time OTP, hashes credential, checks in/out without login, and starts new visit', async () => {
    // 1. Unregistered browser status
    const unregRes = await request(app).get('/api/v1/public/attendance/device/status');
    expect(unregRes.status).toBe(200);
    expect(unregRes.body.data.registered).toBe(false);

    // 2. Unknown device scan is rejected (401)
    const unknownScan = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA1, latitude: 28.6139, longitude: 77.209, accuracy: 10 });
    expect(unknownScan.status).toBe(401);

    // 3. Request & verify enrollment OTP
    const otpReq = await request(app)
      .post('/api/v1/public/attendance/device/enroll-otp/request')
      .send({ qrToken: qrTokenA1, email: customerEmail });
    expect(otpReq.status).toBe(200);

    const otp = extractLatestOtp(customerEmail);
    const verifyRes = await request(app)
      .post('/api/v1/public/attendance/device/enroll-otp/verify')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        qrToken: qrTokenA1,
        email: customerEmail,
        otp,
        deviceUuid: 'browser-uuid-11111111',
        deviceLabel: 'Pixel Chrome'
      });
    expect(verifyRes.status).toBe(201);
    expect(verifyRes.body.data.device.deviceTokenHash).toBeUndefined();
    const deviceCookie = extractCookie(verifyRes, 'mk_device_token');
    expect(deviceCookie).toContain('mk_device_token=');

    // Verify DB stores hash only, never plaintext
    const storedDevice = await CustomerDeviceModel.findById(verifyRes.body.data.device._id);
    expect(storedDevice?.deviceTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(deviceCookie).not.toContain(storedDevice!.deviceTokenHash);

    // 4. Device status is now registered
    const statusRes = await request(app)
      .get('/api/v1/public/attendance/device/status')
      .set('Cookie', deviceCookie);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.registered).toBe(true);
    expect(statusRes.body.data.customer.fullName).toBe('Rohan Kapoor');

    // 5. Cross-tenant scan is rejected (403)
    const crossTenantScan = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenB, latitude: 28.6139, longitude: 77.209, accuracy: 10 });
    expect(crossTenantScan.status).toBe(403);

    // 6. Outside geofence under STRICT is rejected (400)
    const outsideScan = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA1, latitude: 28.7, longitude: 77.209, accuracy: 10 });
    expect(outsideScan.status).toBe(400);

    // 7. Valid scan -> Automatic CHECK_IN
    const scanIn = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        qrToken: qrTokenA1,
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 10,
        idempotencyKey: 'dev-scan-in-1'
      });
    expect(scanIn.status).toBe(201);
    expect(scanIn.body.data.action).toBe('CHECK_IN');
    const attId = scanIn.body.data.attendance._id;

    // 8. Idempotency replay returns same CHECK_IN without duplicating
    const replayIn = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        qrToken: qrTokenA1,
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 10,
        idempotencyKey: 'dev-scan-in-1'
      });
    expect(replayIn.status).toBe(201);
    expect(replayIn.body.data.attendance._id).toBe(attId);
    expect(replayIn.body.data.isIdempotentReplay).toBe(true);

    // 9. Cross-branch checkout is rejected (400)
    const wrongBranchOut = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA2 });
    expect(wrongBranchOut.status).toBe(400);

    // 10. Second scan at same branch -> Automatic CHECK_OUT closing same record
    const scanOut = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        qrToken: qrTokenA1,
        latitude: 28.6139,
        longitude: 77.209,
        accuracy: 10,
        idempotencyKey: 'dev-scan-out-1'
      });
    expect(scanOut.status).toBe(200);
    expect(scanOut.body.data.action).toBe('CHECK_OUT');
    expect(scanOut.body.data.attendance._id).toBe(attId);
    expect(scanOut.body.data.attendance.status).toBe(AttendanceStatus.COMPLETED);

    // 11. Third scan -> New visit CHECK_IN allowed on same day
    const scanIn2 = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', deviceCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA1, latitude: 28.6139, longitude: 77.209, accuracy: 10 });
    expect(scanIn2.status).toBe(201);
    expect(scanIn2.body.data.action).toBe('CHECK_IN');
    expect(scanIn2.body.data.attendance._id).not.toBe(attId);
  });

  it('supports device replacement via staff code, revokes old device, and enforces block/revoke/QR expiry', async () => {
    // 1. Staff issues replacement enrollment code
    const codeRes = await request(app)
      .post('/api/v1/attendance/devices/issue-enrollment-code')
      .set(ownerHeadersA)
      .send({ customerId: customerIdA, replaceExisting: true });
    expect(codeRes.status).toBe(201);
    const enrollmentCode = codeRes.body.data.enrollmentCode;

    // 2. Enroll new device with code
    const enrollRes = await request(app)
      .post('/api/v1/public/attendance/device/enroll-code')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({
        qrToken: qrTokenA1,
        enrollmentCode,
        deviceUuid: 'browser-uuid-22222222',
        deviceLabel: 'New iPhone'
      });
    expect(enrollRes.status).toBe(201);
    const newCookie = extractCookie(enrollRes, 'mk_device_token');
    const newDeviceId = enrollRes.body.data.device._id;

    // Verify old device was marked REVOKED
    const activeDevices = await CustomerDeviceModel.find({
      tenantId: ctxA.tenant._id,
      customerId: customerIdA,
      status: 'ACTIVE'
    });
    expect(activeDevices.length).toBe(1);
    expect(activeDevices[0]._id.toString()).toBe(newDeviceId);

    // 3. Switch branch 1 to LENIENT and test scan without GPS
    await request(app)
      .patch(`/api/v1/branches/${ctxA.branch._id}/geofence`)
      .set(ownerHeadersA)
      .send({ locationPolicy: LocationPolicy.LENIENT });

    const lenientRes = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', newCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA1 });
    expect(lenientRes.status).toBe(200); // Closes previous OPEN session from test 1!
    expect(lenientRes.body.data.action).toBe('CHECK_OUT');

    // 4. Staff blocks device -> scan rejected with 403
    const blockRes = await request(app)
      .post(`/api/v1/attendance/devices/${newDeviceId}/block`)
      .set(ownerHeadersA)
      .send({ reason: 'Lost phone reported by customer' });
    expect(blockRes.status).toBe(200);

    const blockedScan = await request(app)
      .post('/api/v1/public/attendance/scan')
      .set('Cookie', newCookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ qrToken: qrTokenA1 });
    expect(blockedScan.status).toBe(403);

    // 5. Expired QR is rejected
    await AttendanceQrModel.findByIdAndUpdate(qrIdA1, {
      expiresAt: new Date(Date.now() - 60_000)
    });
    const expiredQrRes = await request(app)
      .post('/api/v1/public/attendance/qr/validate')
      .send({ qrToken: qrTokenA1 });
    expect(expiredQrRes.status).toBe(400);

    // 6. Audit logs exist
    const audits = await AuditLogModel.find({
      tenantId: ctxA.tenant._id,
      action: {
        $in: [
          'CUSTOMER_DEVICE_REGISTERED',
          'CUSTOMER_DEVICE_REPLACED',
          'CUSTOMER_DEVICE_BLOCKED',
          'ATTENDANCE_DEVICE_CHECK_IN',
          'ATTENDANCE_DEVICE_CHECK_OUT'
        ]
      }
    });
    expect(audits.length).toBeGreaterThanOrEqual(4);
  });
});
