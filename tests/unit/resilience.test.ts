import { describe, it, expect } from 'vitest';
import { envSchema } from '../../src/config/env';
import { DistributedLock } from '../../src/jobs/jobLock.model';
import { ReminderClaimModel } from '../../src/jobs/reminderClaim.model';
import { SubscriptionReminderJob } from '../../src/jobs/subscriptionReminder.job';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { UserModel } from '../../src/modules/users/user.model';
import { SubscriptionStatus } from '../../src/shared/enums/subscriptionStatus.enum';
import { AuditService } from '../../src/shared/audit/audit.service';
import { AppError } from '../../src/shared/errors/appError';
import { Types } from 'mongoose';

describe('Unit Tests: Resilience, Environment Validation & Job Safety', () => {
  it('rejects development placeholders and insecure cookie settings in production environment', () => {
    const invalidProdConfig = {
      NODE_ENV: 'production',
      PORT: 5000,
      MONGODB_URI: 'mongodb://localhost:27017/prod_db', // Invalid: localhost
      JWT_ACCESS_SECRET: 'your-super-secure-jwt-access-secret-minimum-32-chars-long', // Invalid: placeholder
      JWT_REFRESH_SECRET: 'your-super-secure-jwt-access-secret-minimum-32-chars-long', // Invalid: identical
      COOKIE_SECRET: 'development-cookie-secret-min-16-chars', // Invalid: placeholder
      COOKIE_SECURE: false, // Invalid: must be true
      COOKIE_DOMAIN: 'localhost', // Invalid: localhost
      CORS_ORIGINS: 'http://localhost:3000', // Invalid: localhost
      EMAIL_PROVIDER: 'gmail',
      SMTP_USER: 'user@gmail.com', // Invalid: placeholder
      SMTP_PASSWORD: 'password', // Invalid: placeholder
      SUPER_ADMIN_EMAIL: 'admin@prod.com'
    };

    const parseResult = envSchema.safeParse(invalidProdConfig);
    expect(parseResult.success).toBe(false);

    if (!parseResult.success) {
      const issuePaths = parseResult.error.issues.map((i) => i.path[0]);
      expect(issuePaths).toContain('JWT_ACCESS_SECRET');
      expect(issuePaths).toContain('JWT_REFRESH_SECRET');
      expect(issuePaths).toContain('COOKIE_SECURE');
      expect(issuePaths).toContain('COOKIE_DOMAIN');
      expect(issuePaths).toContain('CORS_ORIGINS');
      expect(issuePaths).toContain('SMTP_USER');
      expect(issuePaths).toContain('SMTP_PASSWORD');
      expect(issuePaths).toContain('MONGODB_URI');
    }
  });

  it('parses string boolean env flags ("false" / "true") accurately for SMTP_SECURE and COOKIE_SECURE', () => {
    const baseConfig = {
      NODE_ENV: 'development',
      MONGODB_URI: 'mongodb://localhost:27017/dev_db',
      JWT_ACCESS_SECRET: 'dev-access-secret-minimum-32-chars-long',
      JWT_REFRESH_SECRET: 'dev-refresh-secret-minimum-32-chars-long',
      SUPER_ADMIN_EMAIL: 'admin@dev.com',
      SMTP_SECURE: 'false',
      COOKIE_SECURE: 'false'
    };

    const falseResult = envSchema.safeParse(baseConfig);
    expect(falseResult.success).toBe(true);
    if (falseResult.success) {
      expect(falseResult.data.SMTP_SECURE).toBe(false);
      expect(falseResult.data.COOKIE_SECURE).toBe(false);
    }

    const trueResult = envSchema.safeParse({
      ...baseConfig,
      SMTP_SECURE: 'true',
      COOKIE_SECURE: 'true'
    });
    expect(trueResult.success).toBe(true);
    if (trueResult.success) {
      expect(trueResult.data.SMTP_SECURE).toBe(true);
      expect(trueResult.data.COOKIE_SECURE).toBe(true);
    }
  });

  it('DistributedLock acquires lease and prevents concurrent lock acquisition', async () => {
    const lockName = `test_lock_${Date.now()}`;
    const owner1 = 'worker_node_1';
    const owner2 = 'worker_node_2';

    // Owner 1 acquires lock
    const res1 = await DistributedLock.acquire(lockName, 60, owner1);
    expect(res1.acquired).toBe(true);

    // Owner 2 attempts to acquire same lock: MUST fail
    const res2 = await DistributedLock.acquire(lockName, 60, owner2);
    expect(res2.acquired).toBe(false);

    // Owner 1 releases lock
    await DistributedLock.release(lockName, owner1);

    // Owner 2 can now acquire lock
    const res3 = await DistributedLock.acquire(lockName, 60, owner2);
    expect(res3.acquired).toBe(true);

    await DistributedLock.release(lockName, owner2);
  });

  it('Subscription reminder job does NOT send expiry-day reminder for already expired subscriptions', async () => {
    const owner = await UserModel.create({
      name: 'Expired Test Owner',
      email: 'expired.owner@test.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });

    const tenant = await TenantModel.create({
      name: 'Expired Tenant',
      slug: `expired-tenant-${Date.now()}`,
      category: 'Gym & Fitness',
      ownerUserId: owner._id,
      status: 'ACTIVE',
      address: { city: 'City', state: 'State', pinCode: '123456', country: 'India', timezone: 'Asia/Kolkata' }
    });

    // Subscription that has ALREADY expired 1 day ago
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const expiredSub = await SaasSubscriptionModel.create({
      tenantId: tenant._id,
      planId: 'free-trial',
      planType: 'TRIAL',
      status: SubscriptionStatus.EXPIRED,
      startDate: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
      endDate: pastDate,
      currentPeriodStart: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
      currentPeriodEnd: pastDate,
      remindersSent: []
    });

    const result = await SubscriptionReminderJob.execute();

    // No claim or reminder email should have been sent for this expired sub
    const claims = await ReminderClaimModel.find({ subscriptionId: expiredSub._id });
    expect(claims).toHaveLength(0);
  });

  it('AuditService throws on failure when strict mode is active for administrative actions', async () => {
    // Calling audit with invalid ObjectId to force failure under strict mode
    await expect(
      AuditService.log({
        actorId: 'invalid-object-id-triggering-cast-error',
        actorType: 'SUPER_ADMIN', // Defaults strict to true
        action: 'SUPER_ADMIN_TEST_FAILURE',
        resourceType: 'Platform',
        strict: true
      })
    ).rejects.toThrow(AppError);
  });
});

