import { describe, it, expect } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { OtpVerificationModel } from '../../src/modules/auth/otpVerification.model';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { env } from '../../src/config/env';
import { TenantStatus } from '../../src/shared/enums/tenantStatus.enum';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Platform Super Admin & Business Suspension', () => {
  const superAdminEmail = env.SUPER_ADMIN_EMAIL;
  let superAdminToken: string;
  let testTenant: any;

  it('Step 1: Super Admin login requests email OTP for allowlisted email', async () => {
    const res = await request
      .post('/api/v1/super-admin/auth/login')
      .send({ email: superAdminEmail });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const otpDoc = await OtpVerificationModel.findOne({
      email: superAdminEmail,
      purpose: 'SUPER_ADMIN_LOGIN',
      isUsed: false
    });
    expect(otpDoc).not.toBeNull();
  });

  it('Step 2: Super Admin verifies OTP and receives platform administrative session', async () => {
    const adminOtp = '112233';
    const otpHash = CryptoUtil.hashOtp(adminOtp, superAdminEmail);

    await OtpVerificationModel.create({
      email: superAdminEmail,
      otpHash,
      purpose: 'SUPER_ADMIN_LOGIN',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      resendCooldownUntil: new Date(Date.now() + 60 * 1000),
      attempts: 0,
      isUsed: false
    });

    const res = await request
      .post('/api/v1/super-admin/auth/verify-otp')
      .send({ email: superAdminEmail, otp: adminOtp });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.role).toBe('SUPER_ADMIN');
    expect(res.body.data.accessToken).toBeDefined();

    superAdminToken = res.body.data.accessToken;

    const meRes = await request
      .get('/api/v1/super-admin/auth/me')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.platformRole).toBe('SUPER_ADMIN');
  });

  it('Step 3: Super Admin suspends a tenant with recorded reason and administrator ID', async () => {
    const owner = await UserModel.create({
      name: 'Suspension Test Owner',
      email: 'owner.suspension@test.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });

    testTenant = await TenantModel.create({
      name: 'Suspension Candidate Gym',
      slug: 'suspend-test-gym',
      category: 'Gym & Fitness',
      ownerUserId: owner._id,
      status: TenantStatus.ACTIVE,
      address: {
        city: 'Delhi',
        state: 'Delhi',
        pinCode: '110001',
        country: 'India',
        timezone: 'Asia/Kolkata'
      }
    });

    const suspendRes = await request
      .post(`/api/v1/super-admin/tenants/${testTenant._id}/suspend`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ reason: 'Terms of service violation - illegal subletting' });

    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.success).toBe(true);
    expect(suspendRes.body.data.status).toBe('SUSPENDED');
    expect(suspendRes.body.data.suspension.isSuspended).toBe(true);
    expect(suspendRes.body.data.suspension.reason).toContain('Terms of service violation');

    const dbTenant = await TenantModel.findById(testTenant._id);
    expect(dbTenant!.status).toBe(TenantStatus.SUSPENDED);
    expect(dbTenant!.suspension.isSuspended).toBe(true);
  });

  it('Step 4: Super Admin reactivates suspended tenant', async () => {
    const reactivateRes = await request
      .post(`/api/v1/super-admin/tenants/${testTenant._id}/reactivate`)
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.success).toBe(true);
    expect(reactivateRes.body.data.status).toBe('ACTIVE');

    const dbTenant = await TenantModel.findById(testTenant._id);
    expect(dbTenant!.status).toBe(TenantStatus.ACTIVE);
    expect(dbTenant!.suspension.isSuspended).toBe(false);
  });

  it('Step 5: Verifies platform health checks (liveness and readiness)', async () => {
    const liveRes = await request.get('/health/live');
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.data.status).toBe('UP');

    const readyRes = await request.get('/health/ready');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.data.status).toBe('READY');
    expect(readyRes.body.data.database).toBe('CONNECTED');
  });
});

