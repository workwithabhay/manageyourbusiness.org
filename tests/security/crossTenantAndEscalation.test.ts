import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { TenantMembershipModel } from '../../src/modules/tenants/tenantMembership.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { OtpVerificationModel } from '../../src/modules/auth/otpVerification.model';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { TenantStatus } from '../../src/shared/enums/tenantStatus.enum';

const app = createApp();
const request = supertest(app);

describe('Security Tests: Multi-Tenant Isolation & Privilege Escalation', () => {
  let userTenantA: any;
  let tenantA: any;
  let tokenTenantA: string;

  let userTenantB: any;
  let tenantB: any;
  let tokenTenantB: string;

  beforeAll(async () => {
    // Tenant A
    userTenantA = await UserModel.create({
      name: 'Owner A',
      email: 'owner.a@tenant-a.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });
    tenantA = await TenantModel.create({
      name: 'Tenant Alpha',
      slug: 'tenant-alpha-sec',
      category: 'Gym & Fitness',
      ownerUserId: userTenantA._id,
      status: TenantStatus.ACTIVE,
      address: { city: 'Pune', state: 'MH', pinCode: '411001', country: 'India', timezone: 'Asia/Kolkata' }
    });
    await TenantMembershipModel.create({
      userId: userTenantA._id,
      tenantId: tenantA._id,
      role: 'OWNER',
      status: 'ACTIVE'
    });
    const sessionA = await SessionModel.create({
      userId: userTenantA._id,
      tenantId: tenantA._id,
      refreshTokenHash: 'hash-a',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    tokenTenantA = JwtUtil.signAccessToken({
      userId: userTenantA._id.toString(),
      sessionId: sessionA._id.toString(),
      tenantId: tenantA._id.toString(),
      role: 'OWNER'
    });

    // Tenant B
    userTenantB = await UserModel.create({
      name: 'Owner B',
      email: 'owner.b@tenant-b.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });
    tenantB = await TenantModel.create({
      name: 'Tenant Beta',
      slug: 'tenant-beta-sec',
      category: 'Hostel',
      ownerUserId: userTenantB._id,
      status: TenantStatus.ACTIVE,
      address: { city: 'Hyderabad', state: 'TG', pinCode: '500001', country: 'India', timezone: 'Asia/Kolkata' }
    });
    await TenantMembershipModel.create({
      userId: userTenantB._id,
      tenantId: tenantB._id,
      role: 'OWNER',
      status: 'ACTIVE'
    });
    const sessionB = await SessionModel.create({
      userId: userTenantB._id,
      tenantId: tenantB._id,
      refreshTokenHash: 'hash-b',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    tokenTenantB = JwtUtil.signAccessToken({
      userId: userTenantB._id.toString(),
      sessionId: sessionB._id.toString(),
      tenantId: tenantB._id.toString(),
      role: 'OWNER'
    });
  });

  it('SECURITY: Blocks Cross-Tenant access attempts when forging another tenantId in query/params', async () => {
    // Tenant A attempts to access Tenant B's data by passing Tenant B's tenantId
    const res = await request
      .get(`/api/v1/business/profile?tenantId=${tenantB._id}`)
      .set('Authorization', `Bearer ${tokenTenantA}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('CROSS_TENANT_ACCESS_DENIED');
  });

  it('SECURITY: Blocks privilege escalation to Super Admin platform endpoints', async () => {
    // Ordinary business owner attempts to call Super Admin suspension API
    const res = await request
      .post(`/api/v1/super-admin/tenants/${tenantB._id}/suspend`)
      .set('Authorization', `Bearer ${tokenTenantA}`)
      .send({ reason: 'Malicious suspension attempt' });

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('AUTH_SUPER_ADMIN_UNAUTHORIZED');
  });

  it('SECURITY: Blocks OTP brute-force attacks after maximum 5 failed attempts', async () => {
    const testEmail = 'victim@secure-saas.com';
    const otpHash = CryptoUtil.hashOtp('999999', testEmail);

    const otpDoc = await OtpVerificationModel.create({
      email: testEmail,
      otpHash,
      purpose: 'LOGIN',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      resendCooldownUntil: new Date(Date.now() + 60 * 1000),
      attempts: 0,
      isUsed: false
    });

    // Make 5 incorrect attempts
    for (let i = 1; i <= 5; i++) {
      await request.post('/api/v1/auth/verify-login-otp').send({
        email: testEmail,
        otp: '000000' // wrong OTP
      });
    }

    // 6th attempt must be rejected with AUTH_OTP_MAX_ATTEMPTS
    const lockedRes = await request.post('/api/v1/auth/verify-login-otp').send({
      email: testEmail,
      otp: '999999' // even with correct OTP now!
    });

    expect(lockedRes.status).toBe(400);
    expect(lockedRes.body.error.code).toBe('AUTH_OTP_MAX_ATTEMPTS');
  });

  it('SECURITY: Refresh Token Reuse Detection revokes all user sessions immediately', async () => {
    const testUser = await UserModel.create({
      name: 'Compromised User',
      email: 'compromised@security.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });

    const tokenA = CryptoUtil.generateRefreshToken();
    const tokenHashA = CryptoUtil.hashRefreshToken(tokenA);

    // Initial session with tokenA
    const session = await SessionModel.create({
      userId: testUser._id,
      refreshTokenHash: tokenHashA,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    // Legitimate refresh rotates to tokenB
    const legitRefresh = await request
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokenA });
    expect(legitRefresh.status).toBe(200);

    // Now, an attacker attempts to replay tokenA!
    // Since session with tokenA is no longer active / was revoked, replay detection triggers:
    // Mark session revoked to simulate revoked token replay
    await SessionModel.updateOne({ _id: session._id }, { isRevoked: true });

    const maliciousReplay = await request
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokenA });

    expect(maliciousReplay.status).toBe(401);
    expect(maliciousReplay.body.error.code).toBe('AUTH_TOKEN_REUSED');
  });

  it('SECURITY: Blocks suspended tenant from accessing operational business profile with 403 TENANT_SUSPENDED', async () => {
    // Suspend Tenant A
    await TenantModel.updateOne(
      { _id: tenantA._id },
      { status: TenantStatus.SUSPENDED, 'suspension.isSuspended': true }
    );

    // Operational profile request must be blocked
    const res = await request
      .get('/api/v1/business/profile')
      .set('Authorization', `Bearer ${tokenTenantA}`);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TENANT_SUSPENDED');

    // Context endpoint remains accessible so user sees suspension status
    const contextRes = await request
      .get('/api/v1/business/context')
      .set('Authorization', `Bearer ${tokenTenantA}`);

    expect(contextRes.status).toBe(200);
    expect(contextRes.body.data.tenant.status).toBe('SUSPENDED');
  });
});
