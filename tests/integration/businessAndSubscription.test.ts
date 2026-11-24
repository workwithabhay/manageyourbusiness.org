import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { TenantMembershipModel } from '../../src/modules/tenants/tenantMembership.model';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { BusinessCategory, TenantStatus } from '../../src/shared/enums/tenantStatus.enum';
import { SubscriptionStatus } from '../../src/shared/enums/subscriptionStatus.enum';
import { SubscriptionReminderJob } from '../../src/jobs/subscriptionReminder.job';
import { EmailService } from '../../src/integrations/email/email.service';
import { MockEmailProvider } from '../../src/integrations/email/mock.provider';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Business Operations & SaaS Subscription Lifecycle', () => {
  let user: any;
  let tenant: any;
  let session: any;
  let accessToken: string;

  beforeAll(async () => {
    user = await UserModel.create({
      name: 'Gym Owner',
      email: 'owner@gymops.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });

    tenant = await TenantModel.create({
      name: 'Power Gym',
      slug: 'power-gym-test',
      category: BusinessCategory.GYM_FITNESS,
      ownerUserId: user._id,
      status: TenantStatus.ACTIVE,
      address: {
        city: 'Mumbai',
        state: 'Maharashtra',
        pinCode: '400001',
        country: 'India',
        timezone: 'Asia/Kolkata'
      }
    });

    await TenantMembershipModel.create({
      userId: user._id,
      tenantId: tenant._id,
      role: 'OWNER',
      status: 'ACTIVE'
    });

    // 30-day trial subscription
    const now = new Date();
    await SaasSubscriptionModel.create({
      tenantId: tenant._id,
      planId: 'free-trial',
      planType: 'TRIAL',
      status: SubscriptionStatus.TRIAL,
      startDate: now,
      endDate: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      currentPeriodStart: now,
      currentPeriodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)
    });

    session = await SessionModel.create({
      userId: user._id,
      tenantId: tenant._id,
      refreshTokenHash: 'hash-session',
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: tenant._id.toString(),
      role: 'OWNER'
    });
  });

  it('retrieves business profile and context', async () => {
    const res = await request
      .get('/api/v1/business/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Power Gym');

    const contextRes = await request
      .get('/api/v1/business/context')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(contextRes.status).toBe(200);
    expect(contextRes.body.data.tenant.name).toBe('Power Gym');
    expect(contextRes.body.data.subscription.isTrial).toBe(true);
  });

  it('updates business profile with validation and tenant scoping', async () => {
    const updateRes = await request
      .patch('/api/v1/business/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: 'Power Gym Premium',
        description: 'Updated description for test'
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.success).toBe(true);
    expect(updateRes.body.data.name).toBe('Power Gym Premium');

    const updatedTenant = await TenantModel.findById(tenant._id);
    expect(updatedTenant!.name).toBe('Power Gym Premium');
  });

  it('lists active seeded plans and current subscription', async () => {
    const plansRes = await request.get('/api/v1/subscriptions/plans');
    expect(plansRes.status).toBe(200);
    expect(plansRes.body.data).toHaveLength(3);

    const currentSubRes = await request
      .get('/api/v1/subscriptions/current')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(currentSubRes.status).toBe(200);
    expect(currentSubRes.body.data.status).toBe('TRIAL');
    expect(currentSubRes.body.data.remainingDays).toBeGreaterThan(0);
  });

  it('creates checkout intent for commercial plan without faking payment confirmation', async () => {
    const intentRes = await request
      .post('/api/v1/subscriptions/checkout-intent')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ planId: 'growth' });

    expect(intentRes.status).toBe(201);
    expect(intentRes.body.success).toBe(true);
    expect(intentRes.body.data.amountPaise).toBe(79900); // ₹799
    expect(intentRes.body.data.status).toBe('PAYMENT_PENDING');
    expect(intentRes.body.data.orderId).toBeDefined();
  });

  it('enforces subscription expiry: allows billing/profile access but blocks protected operations', async () => {
    // Expire subscription
    const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000); // 1 day ago
    await SaasSubscriptionModel.updateOne(
      { tenantId: tenant._id },
      { status: SubscriptionStatus.EXPIRED, currentPeriodEnd: pastDate }
    );

    // Business profile retrieval (read-only billing/status) is permitted
    const profileRes = await request
      .get('/api/v1/business/profile')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(profileRes.status).toBe(200);

    // Operational mutation (e.g. updating profile/operations protected by subscriptionGuard) is blocked with 403
    const updateRes = await request
      .patch('/api/v1/business/profile')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: 'Should Be Blocked' });

    expect(updateRes.status).toBe(403);
    expect(updateRes.body.success).toBe(false);
    expect(updateRes.body.error.code).toBe('SUBSCRIPTION_EXPIRED');
  });

  it('executes durable, idempotent subscription reminder job', async () => {
    const mockEmailProvider = EmailService.getProvider() as MockEmailProvider;
    mockEmailProvider.clear();

    // Set subscription to expire in 3 days
    const threeDaysFromNow = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000 - 10000);
    await SaasSubscriptionModel.updateOne(
      { tenantId: tenant._id },
      {
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: threeDaysFromNow,
        remindersSent: []
      }
    );

    // Run job
    const run1 = await SubscriptionReminderJob.execute();
    expect(run1.sentCount).toBe(1);
    expect(mockEmailProvider.sentEmails).toHaveLength(1);

    // Check database state
    const subAfter = await SaasSubscriptionModel.findOne({ tenantId: tenant._id });
    expect(subAfter!.remindersSent).toContain('3_DAY');

    // Re-run job: Idempotency check! No duplicate email must be sent!
    const run2 = await SubscriptionReminderJob.execute();
    expect(run2.sentCount).toBe(0);
    expect(mockEmailProvider.sentEmails).toHaveLength(1); // unchanged!
  });
});
