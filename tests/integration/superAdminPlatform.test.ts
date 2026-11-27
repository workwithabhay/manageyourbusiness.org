import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { TenantMembershipModel } from '../../src/modules/tenants/tenantMembership.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { SaasPlanModel } from '../../src/modules/plans/plan.model';
import { PaymentModel } from '../../src/modules/payments/payment.model';
import { OtpVerificationModel } from '../../src/modules/auth/otpVerification.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { AuditLogModel } from '../../src/shared/audit/auditLog.model';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { env } from '../../src/config/env';
import { TenantStatus, BusinessCategory } from '../../src/shared/enums/tenantStatus.enum';
import { SubscriptionStatus, PlanType } from '../../src/shared/enums/subscriptionStatus.enum';
import { PaymentStatus, PaymentMethod } from '../../src/shared/enums/payment.enum';
import { CustomerStatus } from '../../src/shared/enums/customerStatus.enum';
import { PlatformRole, TenantRole } from '../../src/shared/enums/roles.enum';

const app = createApp();
const request = supertest(app);

describe('Integration Tests: Phase 7 — Super Admin, Platform Analytics, Security & Operations', () => {
  const superAdminEmail = 'platform.admin@100cr.com';
  let originalSuperAdminEmail: string;
  let superAdminToken: string;
  let superAdminSessionId: string;
  let testTenantId: string;
  let secondTenantId: string;
  let testCustomerId: string;
  let testPlanId: string = 'growth_monthly';

  beforeAll(async () => {
    originalSuperAdminEmail = env.SUPER_ADMIN_EMAIL;
    // Set environment allowlist to include test super admin
    env.SUPER_ADMIN_EMAIL = superAdminEmail;
    env.SUPER_ADMIN_EMAILS = `${superAdminEmail},secondary.admin@100cr.com`;

    // Ensure SaaS plans exist
    await SaasPlanModel.findOneAndUpdate(
      { planId: 'starter' },
      {
        planId: 'starter',
        name: 'Starter Plan',
        type: PlanType.STARTER,
        pricePaise: 499900,
        billingCycle: 'monthly',
        maxBranches: 1,
        maxStaff: 3,
        maxCustomers: 500,
        features: ['basic_crm'],
        isActive: true
      },
      { upsert: true, new: true }
    );

    await SaasPlanModel.findOneAndUpdate(
      { planId: 'growth' },
      {
        planId: 'growth',
        name: 'Growth Plan',
        type: PlanType.GROWTH,
        pricePaise: 999900,
        billingCycle: 'monthly',
        maxBranches: 5,
        maxStaff: 10,
        maxCustomers: 2500,
        features: ['crm', 'attendance', 'reviews'],
        isActive: true
      },
      { upsert: true, new: true }
    );
  });

  afterAll(async () => {
    env.SUPER_ADMIN_EMAIL = originalSuperAdminEmail;
  });

  // ==========================================================================
  // 1. Super Admin Authentication & Allowlist Security
  // ==========================================================================
  describe('1. Super Admin Authentication & Allowlist Security', () => {
    it('1.1: Rejects login for non-allowlisted email with generic message (no OTP generated)', async () => {
      const nonAllowlisted = 'intruder@randomcorp.com';
      const res = await request
        .post('/api/v1/super-admin/auth/login')
        .send({ email: nonAllowlisted });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toContain('If this email is an authorized Platform Super Administrator');

      // Crucial security check: OTP must NOT be created in database
      const otpDoc = await OtpVerificationModel.findOne({
        email: nonAllowlisted,
        purpose: 'SUPER_ADMIN_LOGIN'
      });
      expect(otpDoc).toBeNull();
    });

    it('1.2: Requests OTP successfully for allowlisted email', async () => {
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
      expect(otpDoc?.otpHash).toBeDefined();
    });

    it('1.3: Fails verification on invalid OTP and increments attempt counter', async () => {
      const res = await request
        .post('/api/v1/super-admin/auth/verify-otp')
        .send({ email: superAdminEmail, otp: '000000' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain('Invalid Super Admin verification code');
      expect(res.body.error.code).toBe('VALIDATION_ERROR');

      const otpDoc = await OtpVerificationModel.findOne({
        email: superAdminEmail,
        purpose: 'SUPER_ADMIN_LOGIN',
        isUsed: false
      });
      expect(otpDoc!.attempts).toBeGreaterThanOrEqual(1);
    });

    it('1.4: Successfully verifies OTP and establishes platform Super Admin session', async () => {
      const adminOtp = '654321';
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
      expect(res.body.data.role).toBe(PlatformRole.SUPER_ADMIN);
      expect(res.body.data.user.platformRole).toBe(PlatformRole.SUPER_ADMIN);
      expect(res.body.data.session.id).toBeDefined();

      superAdminToken = res.body.data.accessToken;
      superAdminSessionId = res.body.data.session.id;

      // Verify OTP is atomically marked as used
      const consumedOtp = await OtpVerificationModel.findOne({
        email: superAdminEmail,
        otpHash
      });
      expect(consumedOtp!.isUsed).toBe(true);
    });

    it('1.5: One-time consumption: prevents replaying an already-consumed OTP', async () => {
      const res = await request
        .post('/api/v1/super-admin/auth/verify-otp')
        .send({ email: superAdminEmail, otp: '654321' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('1.6: Authenticated Super Admin can fetch their profile via GET /auth/me', async () => {
      const res = await request
        .get('/api/v1/super-admin/auth/me')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user.email).toBe(superAdminEmail);
      expect(res.body.data.user.platformRole).toBe(PlatformRole.SUPER_ADMIN);
      expect(res.body.data.session.id).toBe(superAdminSessionId);
    });
  });

  // ==========================================================================
  // 2. Authorization Boundaries & Security Hardening
  // ==========================================================================
  describe('2. Authorization Boundaries & Security Hardening', () => {
    it('2.1: Tenant OWNER session cannot access Super Admin endpoints even if email matches allowlist', async () => {
      // Create user that matches allowlisted email but registers as a tenant owner
      const tenantOwner = await UserModel.create({
        name: 'Allowlisted Tenant Owner',
        email: 'secondary.admin@100cr.com', // In env.SUPER_ADMIN_EMAILS
        status: 'ACTIVE',
        isEmailVerified: true
      });

      const tenant = await TenantModel.create({
        name: 'Secondary Admin Gym',
        slug: 'secondary-gym',
        category: BusinessCategory.GYM_FITNESS,
        ownerUserId: tenantOwner._id,
        status: TenantStatus.ACTIVE,
        address: {
          city: 'Mumbai',
          state: 'Maharashtra',
          pinCode: '400001',
          country: 'India',
          timezone: 'Asia/Kolkata'
        }
      });

      const tenantSession = await SessionModel.create({
        userId: tenantOwner._id,
        tenantId: tenant._id, // Tenant session, NOT platform session
        refreshTokenHash: 'fake_hash',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      // Tenant owner token has role: OWNER
      const tenantToken = JwtUtil.signAccessToken({
        userId: tenantOwner._id.toString(),
        sessionId: tenantSession._id.toString(),
        tenantId: tenant._id.toString(),
        role: TenantRole.OWNER
      });

      // Attempt Super Admin dashboard access with tenant token
      const res = await request
        .get('/api/v1/super-admin/dashboard/overview')
        .set('Authorization', `Bearer ${tenantToken}`);

      // Must be forbidden because token has role: OWNER and session has tenantId
      expect(res.status).toBe(403);
      expect(res.body.success).toBe(false);
    });

    it('2.2: Dynamic allowlist revocation: removing email immediately rejects active tokens', async () => {
      // Create temporary token for a third admin
      const tempEmail = 'revokable.admin@100cr.com';
      env.SUPER_ADMIN_EMAILS = `${superAdminEmail},${tempEmail}`;

      const tempUser = await UserModel.create({
        name: 'Revokable Admin',
        email: tempEmail,
        platformRole: PlatformRole.SUPER_ADMIN,
        status: 'ACTIVE',
        isEmailVerified: true
      });

      const tempSession = await SessionModel.create({
        userId: tempUser._id,
        tenantId: null,
        refreshTokenHash: 'temp_hash',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      const tempToken = JwtUtil.signAccessToken({
        userId: tempUser._id.toString(),
        sessionId: tempSession._id.toString(),
        role: PlatformRole.SUPER_ADMIN
      });

      // Should succeed while in allowlist
      const successRes = await request
        .get('/api/v1/super-admin/auth/me')
        .set('Authorization', `Bearer ${tempToken}`);
      expect(successRes.status).toBe(200);

      // Remove from allowlist dynamically
      env.SUPER_ADMIN_EMAILS = superAdminEmail;

      // Same token must now be rejected
      const failRes = await request
        .get('/api/v1/super-admin/auth/me')
        .set('Authorization', `Bearer ${tempToken}`);
      expect(failRes.status).toBe(403);
      expect(failRes.body.message).toContain('Platform Super Admin authorization required');
      expect(failRes.body.error.code).toBe('AUTH_SUPER_ADMIN_UNAUTHORIZED');
    });
  });

  // ==========================================================================
  // 3. Platform Dashboard & Verified Revenue Aggregation
  // ==========================================================================
  describe('3. Platform Dashboard & Verified Revenue Aggregation', () => {
    beforeAll(async () => {
      // Seed test business 1
      const owner1 = await UserModel.create({
        name: 'Owner One',
        email: 'owner1@platformtest.com',
        phone: '+919876500001',
        status: 'ACTIVE',
        isEmailVerified: true
      });

      const tenant1 = await TenantModel.create({
        name: 'Apex Fitness Club',
        slug: 'apex-fitness',
        category: BusinessCategory.GYM_FITNESS,
        ownerUserId: owner1._id,
        status: TenantStatus.ACTIVE,
        address: {
          city: 'Bengaluru',
          state: 'Karnataka',
          pinCode: '560001',
          country: 'India',
          timezone: 'Asia/Kolkata'
        }
      });
      testTenantId = tenant1._id.toString();

      const branch1 = await BranchModel.create({
        tenantId: tenant1._id,
        name: 'Indiranagar Branch',
        code: 'IND01',
        status: 'ACTIVE',
        address: {
          city: 'Bengaluru',
          state: 'Karnataka',
          pinCode: '560038',
          country: 'India'
        }
      });

      await SaasSubscriptionModel.create({
        tenantId: tenant1._id,
        planId: 'growth',
        planType: PlanType.GROWTH,
        status: SubscriptionStatus.ACTIVE,
        startDate: new Date(),
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      });

      const customer1 = await CustomerModel.create({
        tenantId: tenant1._id,
        branchId: branch1._id,
        customerCode: 'CUST-001',
        firstName: 'Rahul',
        lastName: 'Sharma',
        fullName: 'Rahul Sharma',
        phone: '+919999900001',
        normalizedPhone: '+919999900001',
        countryCallingCode: '+91',
        status: CustomerStatus.ACTIVE
      });
      testCustomerId = customer1._id.toString();

      // Seed verified customer payment (500000 paise = Rs 5000)
      await PaymentModel.create({
        tenantId: tenant1._id,
        customerId: customer1._id,
        paymentNumber: 'PAY-2026-000001',
        method: PaymentMethod.UPI,
        recordedBy: owner1._id,
        currency: 'INR',
        invoiceAllocations: [],
        receiptNumber: 'RCP-001',
        totalAmount: 500000,
        allocatedAmount: 500000,
        unallocatedAmount: 0,
        refundedAmount: 50000, // 50000 paise refunded
        status: PaymentStatus.PARTIALLY_REFUNDED,
        paymentDate: new Date()
      });

      // Seed pending payment (Must be excluded from verified revenue)
      await PaymentModel.create({
        tenantId: tenant1._id,
        customerId: customer1._id,
        paymentNumber: 'PAY-2026-000002',
        method: PaymentMethod.CASH,
        recordedBy: owner1._id,
        currency: 'INR',
        invoiceAllocations: [],
        receiptNumber: 'RCP-002-PENDING',
        totalAmount: 200000,
        allocatedAmount: 0,
        unallocatedAmount: 200000,
        refundedAmount: 0,
        status: PaymentStatus.PENDING,
        paymentDate: new Date()
      });

      // Seed second business (suspended)
      const owner2 = await UserModel.create({
        name: 'Owner Two',
        email: 'owner2@platformtest.com',
        phone: '+919876500002',
        status: 'ACTIVE',
        isEmailVerified: true
      });

      const tenant2 = await TenantModel.create({
        name: 'Zenith Hostel & PG',
        slug: 'zenith-pg',
        category: BusinessCategory.HOSTEL,
        ownerUserId: owner2._id,
        status: TenantStatus.SUSPENDED,
        suspension: {
          isSuspended: true,
          reason: 'Initial test suspension',
          suspendedAt: new Date()
        },
        address: {
          city: 'Hyderabad',
          state: 'Telangana',
          pinCode: '500001',
          country: 'India',
          timezone: 'Asia/Kolkata'
        }
      });
      secondTenantId = tenant2._id.toString();

      await SaasSubscriptionModel.create({
        tenantId: tenant2._id,
        planId: 'starter',
        planType: PlanType.STARTER,
        status: SubscriptionStatus.SUSPENDED,
        startDate: new Date(),
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
        endDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000)
      });
    });

    it('3.1: Platform Dashboard returns complete business, customer, subscription, and revenue metrics', async () => {
      const res = await request
        .get('/api/v1/super-admin/dashboard/overview')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const d = res.body.data;

      // 1. Business Metrics
      expect(d.businessOverview.totalBusinesses).toBeGreaterThanOrEqual(2);
      expect(d.businessOverview.activeBusinesses).toBeGreaterThanOrEqual(1);
      expect(d.businessOverview.suspendedBusinesses).toBeGreaterThanOrEqual(1);

      // 2. Customer Metrics
      expect(d.customerOverview.totalCustomers).toBeGreaterThanOrEqual(1);
      expect(d.customerOverview.activeCustomers).toBeGreaterThanOrEqual(1);

      // 3. Subscriptions
      expect(d.subscriptionOverview.activeSubscriptions).toBeGreaterThanOrEqual(1);

      // 4. Verified Revenue in integer minor units (paise)
      // Excludes pending, includes 500000 collected, 50000 refunded
      expect(d.revenueOverview.verifiedCustomerCollectionsPaise).toBeGreaterThanOrEqual(500000);
      expect(d.revenueOverview.verifiedCustomerRefundsPaise).toBeGreaterThanOrEqual(50000);
      expect(d.revenueOverview.netCustomerRevenuePaise).toBe(
        d.revenueOverview.verifiedCustomerCollectionsPaise - d.revenueOverview.verifiedCustomerRefundsPaise
      );

      // 5. Operations & Latency
      expect(d.operationalOverview.database.status).toBe('CONNECTED');
      expect(typeof d.operationalOverview.database.latencyMs).toBe('number');
    });

    it('3.2: Platform Analytics endpoint validates date range (startDate <= endDate)', async () => {
      // Invalid date range: startDate after endDate
      const invalidRes = await request
        .get('/api/v1/super-admin/analytics')
        .query({
          startDate: '2026-12-01T00:00:00.000Z',
          endDate: '2026-11-01T00:00:00.000Z'
        })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(invalidRes.status).toBe(400);
      expect(invalidRes.body.success).toBe(false);

      // Valid date range
      const validRes = await request
        .get('/api/v1/super-admin/analytics')
        .query({
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2026-12-31T23:59:59.000Z'
        })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(validRes.status).toBe(200);
      expect(validRes.body.success).toBe(true);
      expect(validRes.body.data.summary.totalCollectedPaise).toBeGreaterThanOrEqual(500000);
      expect(Array.isArray(validRes.body.data.dailyRevenueTimeSeries)).toBe(true);
    });

    it('3.3: Platform Analytics returns zero-safe empty dataset when filter has no matches', async () => {
      const emptyRes = await request
        .get('/api/v1/super-admin/analytics')
        .query({
          category: BusinessCategory.LIBRARY
        })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(emptyRes.status).toBe(200);
      expect(emptyRes.body.data.summary.totalCollectedPaise).toBe(0);
      expect(emptyRes.body.data.summary.netRevenuePaise).toBe(0);
      expect(emptyRes.body.data.summary.newBusinessesCount).toBe(0);
    });
  });

  // ==========================================================================
  // 4. Business Management, Search Sanitization & Suspension Controls
  // ==========================================================================
  describe('4. Business Management, Search Sanitization & Suspension Controls', () => {
    it('4.1: Lists businesses with pagination, filters, and batch enriched counts', async () => {
      const res = await request
        .get('/api/v1/super-admin/businesses')
        .query({ page: 1, limit: 10, status: TenantStatus.ACTIVE })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data.data)).toBe(true);

      const apexGym = res.body.data.data.find((b: any) => b.slug === 'apex-fitness');
      expect(apexGym).toBeDefined();
      expect(apexGym.customerCount).toBeGreaterThanOrEqual(1);
      expect(apexGym.branchCount).toBeGreaterThanOrEqual(1);
      expect(apexGym.subscription.planId).toBe('growth');
      expect(apexGym.owner.email).toBe('owner1@platformtest.com');
    });

    it('4.2: Sanitizes regex special characters in business search without crashing', async () => {
      // Testing chars that would cause Regex SyntaxError if unescaped: [ ( * + ?
      const res = await request
        .get('/api/v1/super-admin/businesses')
        .query({ search: '[Apex]*' })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      // Returns 0 matches safely rather than throwing a 500 internal server error
      expect(res.body.data.total).toBe(0);
    });

    it('4.3: Retrieves complete business detail including branches, subscription, and financial metrics', async () => {
      const res = await request
        .get(`/api/v1/super-admin/businesses/${testTenantId}`)
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const b = res.body.data;
      expect(b.tenant.name).toBe('Apex Fitness Club');
      expect(b.branches.length).toBeGreaterThanOrEqual(1);
      expect(b.subscription.planId).toBe('growth');
      expect(b.metrics.customerCount).toBeGreaterThanOrEqual(1);
      expect(b.metrics.totalCollectedPaise).toBeGreaterThanOrEqual(500000);
    });

    it('4.4: Suspends an active business with mandatory reason and administrator tracking', async () => {
      const res = await request
        .post(`/api/v1/super-admin/businesses/${testTenantId}/suspend`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Compliance audit: KYC documentation missing' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe(TenantStatus.SUSPENDED);
      expect(res.body.data.suspension.isSuspended).toBe(true);
      expect(res.body.data.suspension.reason).toBe('Compliance audit: KYC documentation missing');

      // Verify audit log created
      const audit = await AuditLogModel.findOne({
        action: 'TENANT_SUSPENDED',
        resourceId: testTenantId
      });
      expect(audit).not.toBeNull();
      expect(audit?.actorType).toBe('SUPER_ADMIN');
    });

    it('4.5: Suspended business operations are blocked by tenantStatusGuard', async () => {
      // Attempt to access tenant's business details via tenant API
      const owner = await UserModel.findOne({ email: 'owner1@platformtest.com' });
      const tenantSession = await SessionModel.create({
        userId: owner!._id,
        tenantId: testTenantId,
        refreshTokenHash: 'hash_test',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      const tenantToken = JwtUtil.signAccessToken({
        userId: owner!._id.toString(),
        sessionId: tenantSession._id.toString(),
        tenantId: testTenantId,
        role: TenantRole.OWNER
      });

      // Ensure membership exists so request passes requireMembership and hits tenantStatusGuard
      await TenantMembershipModel.findOneAndUpdate(
        { tenantId: testTenantId, userId: owner!._id },
        {
          tenantId: testTenantId,
          userId: owner!._id,
          role: TenantRole.OWNER,
          status: 'ACTIVE'
        },
        { upsert: true, new: true }
      );

      const res = await request
        .get('/api/v1/business/profile')
        .set('Authorization', `Bearer ${tenantToken}`)
        .set('x-tenant-id', testTenantId);

      // Must be 403 Forbidden with TENANT_SUSPENDED
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('TENANT_SUSPENDED');
    });

    it('4.6: Reactivates the suspended business and restores active operations', async () => {
      const res = await request
        .post(`/api/v1/super-admin/businesses/${testTenantId}/reactivate`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'KYC documents successfully verified' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe(TenantStatus.ACTIVE);

      const dbTenant = await TenantModel.findById(testTenantId);
      expect(dbTenant!.status).toBe(TenantStatus.ACTIVE);
      expect(dbTenant!.suspension.isSuspended).toBe(false);
    });

    it('4.7: Manually adjusts tenant subscription with audit trail', async () => {
      const res = await request
        .put(`/api/v1/super-admin/businesses/${testTenantId}/subscription`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          planTier: 'growth',
          extendDays: 60,
          reason: 'Promotional enterprise extension granted'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const updatedSub = await SaasSubscriptionModel.findOne({ tenantId: testTenantId });
      expect(updatedSub?.planId).toBe('growth');

      // Verify audit log
      const audit = await AuditLogModel.findOne({
        action: 'SUBSCRIPTION_MANUALLY_ADJUSTED',
        resourceId: updatedSub!._id.toString()
      });
      expect(audit).not.toBeNull();
      expect((audit?.metadata as any)?.reason).toBe('Promotional enterprise extension granted');
    });
  });

  // ==========================================================================
  // 5. Platform Audit Logs & Sensitive Field Redaction
  // ==========================================================================
  describe('5. Platform Audit Logs & Sensitive Field Redaction', () => {
    it('5.1: Lists platform audit logs with pagination and filters by actorType', async () => {
      const res = await request
        .get('/api/v1/super-admin/audit-logs')
        .query({ actorType: 'SUPER_ADMIN', page: 1, limit: 10 })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data.data)).toBe(true);
      expect(res.body.data.data.length).toBeGreaterThanOrEqual(1);

      // Verify all returned logs have actorType: SUPER_ADMIN
      for (const log of res.body.data.data) {
        expect(log.actorType).toBe('SUPER_ADMIN');
      }
    });

    it('5.2: Sensitive fields (passwords, tokens, OTPs) are redacted from audit log responses', async () => {
      // Manually create an audit log containing sensitive metadata to verify projection redaction
      await AuditLogModel.create({
        actorType: 'SUPER_ADMIN',
        action: 'SECURITY_TEST_ACTION',
        resourceType: 'Config',
        metadata: {
          token: 'super_secret_jwt_token',
          password: 'plain_password',
          otp: '123456',
          publicInfo: 'visible_data'
        }
      });

      const res = await request
        .get('/api/v1/super-admin/audit-logs')
        .query({ action: 'SECURITY_TEST_ACTION' })
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      const testLog = res.body.data.data.find((l: any) => l.action === 'SECURITY_TEST_ACTION');
      expect(testLog).toBeDefined();
      // Fields excluded via .select('-metadata.token -metadata.password -metadata.otp -metadata.secret')
      expect(testLog.metadata?.token).toBeUndefined();
      expect(testLog.metadata?.password).toBeUndefined();
      expect(testLog.metadata?.otp).toBeUndefined();
    });
  });

  // ==========================================================================
  // 6. Administrative Session Revocation & Operational Health
  // ==========================================================================
  describe('6. Administrative Session Revocation & Operational Health', () => {
    it('6.1: Super Admin can revoke a platform session via POST /auth/sessions/:sessionId/revoke', async () => {
      // Create a target session to revoke
      const targetUser = await UserModel.create({
        name: 'Target Admin',
        email: 'target.admin@100cr.com',
        platformRole: PlatformRole.SUPER_ADMIN,
        status: 'ACTIVE'
      });

      const targetSession = await SessionModel.create({
        userId: targetUser._id,
        tenantId: null,
        refreshTokenHash: 'target_refresh_hash',
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
      });

      const res = await request
        .post(`/api/v1/super-admin/auth/sessions/${targetSession._id}/revoke`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ reason: 'Security compromise investigation' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.revoked).toBe(true);

      const dbSession = await SessionModel.findById(targetSession._id);
      expect(dbSession?.isRevoked).toBe(true);
      expect(dbSession?.revocationReason).toBe('Security compromise investigation');
    });

    it('6.2: Operational Health Metrics returns detailed status, memory, and database connectivity', async () => {
      const res = await request
        .get('/api/v1/super-admin/health/metrics')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.status).toBe('HEALTHY');
      expect(res.body.data.database.status).toBe('CONNECTED');
      expect(res.body.data.memory.heapUsedMb).toBeGreaterThan(0);
      expect(res.body.data.uptimeSeconds).toBeGreaterThanOrEqual(0);
    });

    it('6.3: Super Admin logout revokes session and clears refresh cookie', async () => {
      const res = await request
        .post('/api/v1/super-admin/auth/logout')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.headers['set-cookie']).toBeDefined();

      // Session in DB should now be marked revoked
      const session = await SessionModel.findById(superAdminSessionId);
      expect(session?.isRevoked).toBe(true);
    });
  });
});
