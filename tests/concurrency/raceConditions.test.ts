import { describe, it, expect } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { UserModel } from '../../src/modules/users/user.model';
import { OtpVerificationModel } from '../../src/modules/auth/otpVerification.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { CryptoUtil } from '../../src/shared/utils/crypto';

const app = createApp();
const request = supertest(app);

describe('Concurrency Tests: Race Conditions & Atomic Execution', () => {
  it('CONCURRENCY: Prevents two simultaneous OTP verification requests from consuming the same OTP twice', async () => {
    const email = 'concurrency.test@saas.com';
    const otp = '849201';
    const otpHash = CryptoUtil.hashOtp(otp, email);

    await UserModel.create({
      name: 'Concurrent User',
      email,
      status: 'ACTIVE',
      isEmailVerified: true
    });

    await OtpVerificationModel.create({
      email,
      otpHash,
      purpose: 'LOGIN',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      resendCooldownUntil: new Date(Date.now() + 60 * 1000),
      attempts: 0,
      isUsed: false
    });

    // Fire 2 simultaneous verification requests with the exact same OTP
    const [res1, res2] = await Promise.all([
      request.post('/api/v1/auth/verify-login-otp').send({ email, otp }),
      request.post('/api/v1/auth/verify-login-otp').send({ email, otp })
    ]);

    // Exactly one must succeed and create a session, while the other is rejected as already used/invalid
    const successCount = [res1, res2].filter((r) => r.status === 200).length;
    const failCount = [res1, res2].filter((r) => r.status >= 400).length;

    expect(successCount).toBe(1);
    expect(failCount).toBe(1);

    // Verify OTP document in DB is marked used
    const otpDoc = await OtpVerificationModel.findOne({ email, purpose: 'LOGIN' });
    expect(otpDoc!.isUsed).toBe(true);
  });
});

