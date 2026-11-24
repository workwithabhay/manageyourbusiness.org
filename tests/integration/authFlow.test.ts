import { describe, it, expect } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { OtpVerificationModel } from '../../src/modules/auth/otpVerification.model';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { EmailService } from '../../src/integrations/email/email.service';
import { MockEmailProvider } from '../../src/integrations/email/mock.provider';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Authentication & Business Onboarding Lifecycle', () => {
  const testEmail = 'lead.architect@fitnesshub.com';
  const registrationPayload = {
    name: 'Abhay Lead',
    email: testEmail,
    phone: '+919876543210',
    businessName: 'Fitness Hub Gym',
    businessCategory: 'Gym & Fitness',
    address: {
      street: '100 Ring Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pinCode: '560001',
      country: 'India',
      timezone: 'Asia/Kolkata'
    },
    description: 'Premier health and fitness gym'
  };

  it('Step 1: Successfully initiates business owner registration and dispatches OTP', async () => {
    const mockEmailProvider = EmailService.getProvider() as MockEmailProvider;
    mockEmailProvider.clear();

    const res = await request.post('/api/v1/auth/register').send(registrationPayload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toContain('Verification code sent');
    expect(res.body.data.email).toBe(testEmail.toLowerCase());

    // Security check: Never return raw OTP in API response!
    expect(res.body.data.otp).toBeUndefined();

    // Verify database state
    const user = await UserModel.findOne({ email: testEmail });
    expect(user).not.toBeNull();
    expect(user!.status).toBe('PENDING');
    expect(user!.isEmailVerified).toBe(false);

    const otpDoc = await OtpVerificationModel.findOne({ email: testEmail, isUsed: false });
    expect(otpDoc).not.toBeNull();
    expect(otpDoc!.attempts).toBe(0);

    // Verify email provider received the email
    expect(mockEmailProvider.sentEmails).toHaveLength(1);
    expect(mockEmailProvider.sentEmails[0].to).toBe(testEmail);
  });

  it('Step 2: Prevents duplicate registration for already verified accounts', async () => {
    // Manually mark user as verified for this test
    await UserModel.updateOne({ email: testEmail }, { isEmailVerified: true });

    const res = await request.post('/api/v1/auth/register').send(registrationPayload);
    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('RESOURCE_CONFLICT');

    // Reset back to unverified
    await UserModel.updateOne({ email: testEmail }, { isEmailVerified: false });
  });

  it('Step 3: Verifies email OTP, provisions Tenant, Default Branch, 30-Day Free Trial, and Session', async () => {
    // Issue a known OTP
    const knownOtp = '654321';
    const otpHash = CryptoUtil.hashOtp(knownOtp, testEmail);

    await OtpVerificationModel.create({
      email: testEmail,
      otpHash,
      purpose: 'REGISTRATION',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      resendCooldownUntil: new Date(Date.now() + 60 * 1000),
      attempts: 0,
      isUsed: false
    });

    const verifyRes = await request.post('/api/v1/auth/verify-email').send({
      email: testEmail,
      otp: knownOtp
    });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.data.accessToken).toBeDefined();
    expect(verifyRes.body.data.role).toBe('OWNER');
    expect(verifyRes.body.data.tenant.name).toBe('Fitness Hub Gym');

    const tenantId = verifyRes.body.data.tenant.id;

    // Verify database side-effects
    const user = await UserModel.findOne({ email: testEmail });
    expect(user!.isEmailVerified).toBe(true);
    expect(user!.status).toBe('ACTIVE');

    const tenant = await TenantModel.findById(tenantId);
    expect(tenant).not.toBeNull();
    expect(tenant!.status).toBe('ACTIVE');

    // Default Branch created
    const branch = await BranchModel.findOne({ tenantId: tenant!._id, isDefault: true });
    expect(branch).not.toBeNull();
    expect(branch!.name).toBe('Main Branch');

    // 30-Day Free Trial Activated
    const subscription = await SaasSubscriptionModel.findOne({ tenantId: tenant!._id });
    expect(subscription).not.toBeNull();
    expect(subscription!.planType).toBe('TRIAL');
    expect(subscription!.status).toBe('TRIAL');

    const durationDays = Math.round(
      (subscription!.endDate.getTime() - subscription!.startDate.getTime()) / (1000 * 60 * 60 * 24)
    );
    expect(durationDays).toBe(30);

    // Session created with 24h absolute expiration
    const session = await SessionModel.findOne({ userId: user!._id, isRevoked: false });
    expect(session).not.toBeNull();
    const sessionHours = Math.round(
      (session!.expiresAt.getTime() - session!.createdAt.getTime()) / (1000 * 60 * 60)
    );
    expect(sessionHours).toBe(24);
  });

  it('Step 4: Performs login via email OTP', async () => {
    // Request login OTP
    const loginReqRes = await request.post('/api/v1/auth/login').send({ email: testEmail });
    expect(loginReqRes.status).toBe(200);
    expect(loginReqRes.body.success).toBe(true);

    // Issue known login OTP
    const loginOtp = '789123';
    const otpHash = CryptoUtil.hashOtp(loginOtp, testEmail);

    await OtpVerificationModel.create({
      email: testEmail,
      otpHash,
      purpose: 'LOGIN',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      resendCooldownUntil: new Date(Date.now() + 60 * 1000),
      attempts: 0,
      isUsed: false
    });

    const verifyLoginRes = await request.post('/api/v1/auth/verify-login-otp').send({
      email: testEmail,
      otp: loginOtp
    });

    expect(verifyLoginRes.status).toBe(200);
    expect(verifyLoginRes.body.success).toBe(true);
    expect(verifyLoginRes.body.data.accessToken).toBeDefined();
    expect(verifyLoginRes.body.data.role).toBe('OWNER');
  });

  it('Step 5: Refreshes access token with refresh token rotation and 24h ceiling preservation', async () => {
    // Log in to get tokens
    const user = await UserModel.findOne({ email: testEmail });
    const rawRefreshToken = CryptoUtil.generateRefreshToken();
    const tokenHash = CryptoUtil.hashRefreshToken(rawRefreshToken);
    const absoluteExpiry = new Date(Date.now() + 18 * 60 * 60 * 1000); // 18 hours left

    const session = await SessionModel.create({
      userId: user!._id,
      refreshTokenHash: tokenHash,
      expiresAt: absoluteExpiry,
      isRevoked: false
    });

    const refreshRes = await request
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rawRefreshToken });

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.success).toBe(true);
    expect(refreshRes.body.data.accessToken).toBeDefined();

    // Check database: token was rotated
    const updatedSession = await SessionModel.findById(session._id);
    expect(updatedSession!.refreshTokenHash).not.toBe(tokenHash);

    // Absolute expiry MUST NOT have been extended!
    expect(new Date(updatedSession!.expiresAt).getTime()).toBe(absoluteExpiry.getTime());
  });

  it('Step 6: Handles logout and session revocation', async () => {
    const user = await UserModel.findOne({ email: testEmail });
    const session = await SessionModel.create({
      userId: user!._id,
      refreshTokenHash: 'hash123',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    const accessToken = JwtUtil.signAccessToken({
      userId: user!._id.toString(),
      sessionId: session._id.toString()
    });

    const logoutRes = await request
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.success).toBe(true);

    const revokedSession = await SessionModel.findById(session._id);
    expect(revokedSession!.isRevoked).toBe(true);
    expect(revokedSession!.revocationReason).toBe('USER_LOGOUT');
  });
});
