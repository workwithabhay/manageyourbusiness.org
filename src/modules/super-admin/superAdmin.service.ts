import { Types } from 'mongoose';
import { env } from '../../config/env';
import { UserModel } from '../users/user.model';
import { TenantModel } from '../tenants/tenant.model';
import { BranchModel } from '../branches/branch.model';
import { CustomerModel } from '../customers/customer.model';
import { CustomerMembershipModel } from '../customer-memberships/customerMembership.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { SubscriptionEventModel } from '../subscriptions/subscriptionEvent.model';
import { SaasPlanModel } from '../plans/plan.model';
import { PaymentModel } from '../payments/payment.model';
import { AuditLogModel } from '../../shared/audit/auditLog.model';
import { SessionModel } from '../auth/session.model';
import { AuthRepository } from '../auth/auth.repository';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';
import { CryptoUtil } from '../../shared/utils/crypto';
import { JwtUtil } from '../../shared/utils/jwt';
import { PlatformRole, TenantRole } from '../../shared/enums/roles.enum';
import { EmailService } from '../../integrations/email/email.service';
import { renderOtpEmail } from '../../integrations/email/templates/otpTemplate';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';
import { PaymentStatus } from '../../shared/enums/payment.enum';
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export interface IListBusinessesQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: TenantStatus;
  category?: string;
  planTier?: string;
  sortBy?: 'createdAt' | 'name';
  sortOrder?: 'asc' | 'desc';
}

export interface IAdjustSubscriptionInput {
  planTier?: string;
  extendDays?: number;
  status?: SubscriptionStatus;
  reason: string;
}

export interface IListAuditLogsQuery {
  page?: number;
  limit?: number;
  action?: string;
  actorType?: 'USER' | 'SUPER_ADMIN' | 'SYSTEM' | 'ANONYMOUS';
  resourceType?: string;
  tenantId?: string;
  startDate?: string;
  endDate?: string;
}

export class SuperAdminService {
  /**
   * Retrieves normalized list of configured allowlisted Super Admin emails.
   */
  public static getAllowlistedEmails(): string[] {
    const rawList = env.SUPER_ADMIN_EMAILS || env.SUPER_ADMIN_EMAIL || '';
    return rawList
      .split(',')
      .map((e) => CryptoUtil.normalizeEmail(e.trim()))
      .filter((e) => e.length > 0);
  }

  /**
   * Revalidates if a specific email address is actively authorized on the platform allowlist.
   */
  public static isEmailAllowlisted(email: string): boolean {
    const normalized = CryptoUtil.normalizeEmail(email);
    return this.getAllowlistedEmails().includes(normalized);
  }

  /**
   * Request Super Admin Login OTP
   * Strictest validation: Must match server-side configured allowlist
   */
  public static async requestLoginOtp(
    email: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);

    if (!this.isEmailAllowlisted(normalizedEmail)) {
      // Security: Do not reveal whether this is an authorized admin or not
      return {
        message: 'If this email is an authorized Platform Super Administrator, an OTP has been sent.'
      };
    }

    // Ensure User record exists with SUPER_ADMIN platform role
    let adminUser = await UserModel.findOne({ email: normalizedEmail });
    if (!adminUser) {
      adminUser = await UserModel.create({
        name: 'Super Administrator',
        email: normalizedEmail,
        platformRole: PlatformRole.SUPER_ADMIN,
        status: 'ACTIVE',
        isEmailVerified: true
      });
    } else if (adminUser.platformRole !== PlatformRole.SUPER_ADMIN) {
      adminUser.platformRole = PlatformRole.SUPER_ADMIN;
      await adminUser.save();
    }

    const rawOtp = CryptoUtil.generateOtp();
    const otpHash = CryptoUtil.hashOtp(rawOtp, normalizedEmail);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + env.OTP_EXPIRY_MINUTES * 60 * 1000);
    const resendCooldownUntil = new Date(
      now.getTime() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000
    );

    await AuthRepository.createOtpVerification({
      email: normalizedEmail,
      otpHash,
      purpose: OtpPurpose.SUPER_ADMIN_LOGIN,
      expiresAt,
      resendCooldownUntil,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    const emailContent = renderOtpEmail({
      recipientName: adminUser.name,
      otp: rawOtp,
      purpose: 'Super Admin Authentication',
      expiryMinutes: env.OTP_EXPIRY_MINUTES
    });

    await EmailService.send(
      {
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text
      },
      'SUPER_ADMIN_OTP'
    );

    await AuditService.log({
      actorId: adminUser._id,
      actorType: 'SUPER_ADMIN',
      action: 'SUPER_ADMIN_OTP_REQUESTED',
      resourceType: 'User',
      resourceId: adminUser._id.toString(),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    return {
      message: 'If this email is an authorized Platform Super Administrator, an OTP has been sent.'
    };
  }

  /**
   * Verify Super Admin Login OTP
   */
  public static async verifyLoginOtp(
    email: string,
    otp: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);

    if (!this.isEmailAllowlisted(normalizedEmail)) {
      throw new AuthenticationError('Unauthorized', ErrorCodes.AUTH_SUPER_ADMIN_UNAUTHORIZED);
    }

    const activeOtp = await AuthRepository.findLatestOtp(
      normalizedEmail,
      OtpPurpose.SUPER_ADMIN_LOGIN
    );

    if (!activeOtp) {
      throw new ValidationError('No active Super Admin verification code found.', {
        code: ErrorCodes.AUTH_OTP_INVALID
      });
    }

    if (new Date() > activeOtp.expiresAt) {
      throw new ValidationError('Verification code has expired.', {
        code: ErrorCodes.AUTH_OTP_EXPIRED
      });
    }

    if (activeOtp.attempts >= env.OTP_MAX_ATTEMPTS) {
      throw new ValidationError('Maximum verification attempts exceeded.', {
        code: ErrorCodes.AUTH_OTP_MAX_ATTEMPTS
      });
    }

    const isValid = CryptoUtil.verifyOtpHash(otp, normalizedEmail, activeOtp.otpHash);
    if (!isValid) {
      await AuthRepository.incrementOtpAttempts(activeOtp._id);
      const remainingAttempts = env.OTP_MAX_ATTEMPTS - (activeOtp.attempts + 1);
      throw new ValidationError(
        `Invalid Super Admin verification code. ${Math.max(0, remainingAttempts)} attempts remaining.`,
        { code: ErrorCodes.AUTH_OTP_INVALID, remainingAttempts }
      );
    }

    // Mark OTP used atomically
    const consumedOtp = await AuthRepository.markOtpUsed(activeOtp._id);
    if (!consumedOtp) {
      throw new ValidationError(
        'Verification code has already been verified or invalidated.',
        { code: ErrorCodes.AUTH_OTP_INVALID }
      );
    }

    let user = await UserModel.findOne({ email: normalizedEmail });
    if (!user) {
      user = await UserModel.create({
        name: 'Super Administrator',
        email: normalizedEmail,
        platformRole: PlatformRole.SUPER_ADMIN,
        status: 'ACTIVE',
        isEmailVerified: true
      });
    } else if (user.platformRole !== PlatformRole.SUPER_ADMIN) {
      user.platformRole = PlatformRole.SUPER_ADMIN;
      user.status = 'ACTIVE';
      user.isEmailVerified = true;
      await user.save();
    }

    // Create session (24h absolute lifetime, tenantId: null for platform-level access)
    const rawRefreshToken = CryptoUtil.generateRefreshToken();
    const refreshTokenHash = CryptoUtil.hashRefreshToken(rawRefreshToken);
    const sessionExpiresAt = new Date(
      Date.now() + env.SESSION_MAX_LIFETIME_HOURS * 60 * 60 * 1000
    );

    const session = await AuthRepository.createSession({
      userId: user._id,
      tenantId: null, // Super admin does not belong to a single tenant
      refreshTokenHash,
      expiresAt: sessionExpiresAt,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    user.lastLoginAt = new Date();
    await user.save();

    const accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      role: PlatformRole.SUPER_ADMIN
    });

    await AuditService.log({
      actorId: user._id,
      actorType: 'SUPER_ADMIN',
      action: 'SUPER_ADMIN_LOGIN_SUCCESS',
      resourceType: 'Session',
      resourceId: session._id.toString(),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    return {
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        platformRole: user.platformRole
      },
      role: PlatformRole.SUPER_ADMIN,
      accessToken,
      refreshToken: rawRefreshToken,
      session: {
        id: session._id,
        expiresAt: session.expiresAt
      }
    };
  }

  /**
   * Revoke a specific platform or administrative session.
   */
  public static async revokeSession(
    sessionId: string,
    adminUserId: string,
    reason: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const session = await SessionModel.findById(sessionId);
    if (!session) {
      throw new NotFoundError('Session not found', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    await AuthRepository.revokeSession(session._id, reason);

    await AuditService.log({
      actorId: adminUserId,
      actorType: 'SUPER_ADMIN',
      action: 'SUPER_ADMIN_SESSION_REVOKED',
      resourceType: 'Session',
      resourceId: session._id.toString(),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: { revokedSessionId: sessionId, reason }
    });

    return {
      sessionId: session._id,
      revoked: true,
      message: 'Session has been revoked successfully.'
    };
  }

  /**
   * List businesses with filtering, sanitized search, and pagination.
   */
  public static async listBusinesses(query: IListBusinessesQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter: any = {};

    if (query.status) {
      filter.status = query.status;
    }

    if (query.category) {
      filter.category = query.category;
    }

    if (query.search) {
      const sanitized = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matchingUsers = await UserModel.find({
        $or: [
          { email: { $regex: sanitized, $options: 'i' } },
          { phone: { $regex: sanitized, $options: 'i' } }
        ]
      })
        .select('_id')
        .lean();
      const matchingUserIds = matchingUsers.map((u) => u._id);

      filter.$or = [
        { name: { $regex: sanitized, $options: 'i' } },
        { slug: { $regex: sanitized, $options: 'i' } },
        ...(matchingUserIds.length > 0 ? [{ ownerUserId: { $in: matchingUserIds } }] : [])
      ];
    }

    if (query.planTier) {
      const matchingSubs = await SaasSubscriptionModel.find({
        planId: query.planTier.toLowerCase().trim()
      })
        .select('tenantId')
        .lean();
      const planTenantIds = matchingSubs.map((s) => s.tenantId);
      filter._id = { $in: planTenantIds };
    }

    const sortField = query.sortBy === 'name' ? 'name' : 'createdAt';
    const sortDirection = query.sortOrder === 'asc' ? 1 : -1;

    const [tenants, total] = await Promise.all([
      TenantModel.find(filter)
        .sort({ [sortField]: sortDirection })
        .skip(skip)
        .limit(limit)
        .populate('ownerUserId', 'name email phone status')
        .lean(),
      TenantModel.countDocuments(filter)
    ]);

    // Batch resolve counts and subscriptions
    const tenantIds = tenants.map((t) => t._id);
    const [subscriptions, customerCounts, branchCounts] = await Promise.all([
      SaasSubscriptionModel.find({ tenantId: { $in: tenantIds } }).lean(),
      CustomerModel.aggregate([
        { $match: { tenantId: { $in: tenantIds } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } }
      ]),
      BranchModel.aggregate([
        { $match: { tenantId: { $in: tenantIds } } },
        { $group: { _id: '$tenantId', count: { $sum: 1 } } }
      ])
    ]);

    const subMap = new Map(
      subscriptions.filter((s: any) => s && s.tenantId).map((s: any) => [s.tenantId.toString(), s])
    );
    const custMap = new Map(
      customerCounts.filter((c: any) => c && c._id).map((c: any) => [c._id.toString(), c.count])
    );
    const branchMap = new Map(
      branchCounts.filter((b: any) => b && b._id).map((b: any) => [b._id.toString(), b.count])
    );

    const enriched = tenants.map((tenant: any) => {
      const sub = subMap.get(tenant._id.toString());
      const owner = tenant.ownerUserId || null;

      return {
        _id: tenant._id,
        name: tenant.name,
        slug: tenant.slug,
        category: tenant.category,
        status: tenant.status,
        address: tenant.address,
        createdAt: tenant.createdAt,
        owner: owner
          ? {
              id: owner._id,
              name: owner.name,
              email: owner.email,
              phone: owner.phone
            }
          : null,
        subscription: sub
          ? {
              planId: sub.planId,
              planType: sub.planType,
              status: sub.status,
              currentPeriodEnd: sub.currentPeriodEnd
            }
          : null,
        customerCount: custMap.get(tenant._id.toString()) || 0,
        branchCount: branchMap.get(tenant._id.toString()) || 0,
        suspension: tenant.suspension
      };
    });

    return {
      data: enriched,
      total,
      page,
      pageSize: limit,
      totalPages: Math.ceil(total / limit)
    };
  }

  /**
   * Retrieves full details, metrics, and audit history for a single business.
   */
  public static async getBusinessDetail(tenantId: string | Types.ObjectId) {
    const tId = new Types.ObjectId(tenantId.toString());

    const tenant = await TenantModel.findById(tId).populate('ownerUserId', 'name email phone status');
    if (!tenant) {
      throw new NotFoundError('Business tenant not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    const [
      branches,
      subscription,
      customerCount,
      activeCustomerCount,
      membershipCount,
      paymentAggregate,
      recentAuditLogs
    ] = await Promise.all([
      BranchModel.find({ tenantId: tId }).lean(),
      SaasSubscriptionModel.findOne({ tenantId: tId }).sort({ createdAt: -1 }),
      CustomerModel.countDocuments({ tenantId: tId }),
      CustomerModel.countDocuments({ tenantId: tId, status: CustomerStatus.ACTIVE } as any),
      CustomerMembershipModel.countDocuments({ tenantId: tId }),
      PaymentModel.aggregate([
        {
          $match: {
            tenantId: tId,
            status: {
              $in: [
                PaymentStatus.SUCCESS,
                PaymentStatus.PARTIALLY_REFUNDED,
                PaymentStatus.REFUNDED
              ]
            }
          }
        },
        {
          $group: {
            _id: null,
            totalCollectedPaise: { $sum: '$totalAmount' },
            totalRefundedPaise: { $sum: '$refundedAmount' },
            count: { $sum: 1 }
          }
        }
      ]),
      AuditLogModel.find({ tenantId: tId })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean()
    ]);

    const collectedPaise = paymentAggregate[0]?.totalCollectedPaise || 0;
    const refundedPaise = paymentAggregate[0]?.totalRefundedPaise || 0;

    const sanitizedAuditLogs = recentAuditLogs.map((log: any) => {
      if (log.metadata && typeof log.metadata === 'object') {
        const { token, password, otp, secret, ...safeMetadata } = log.metadata;
        return { ...log, metadata: safeMetadata };
      }
      return log;
    });

    return {
      tenant,
      owner: tenant.ownerUserId,
      branches,
      subscription,
      metrics: {
        customerCount,
        activeCustomerCount,
        membershipCount,
        totalCollectedPaise: collectedPaise,
        totalRefundedPaise: refundedPaise,
        netRevenuePaise: Math.max(0, collectedPaise - refundedPaise),
        paymentCount: paymentAggregate[0]?.count || 0
      },
      recentAuditLogs: sanitizedAuditLogs
    };
  }

  /**
   * Suspend a business tenant
   */
  public static async suspendTenant(
    tenantId: string | Types.ObjectId,
    reason: string,
    adminUser: { id: string; email: string; ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const tenant = await TenantModel.findById(tenantId);
    if (!tenant) {
      throw new NotFoundError('Business tenant not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    tenant.status = TenantStatus.SUSPENDED;
    tenant.suspension = {
      isSuspended: true,
      reason,
      suspendedAt: new Date(),
      suspendedBy: new Types.ObjectId(adminUser.id)
    };

    await tenant.save();

    await AuditService.log({
      actorId: adminUser.id,
      actorType: 'SUPER_ADMIN',
      tenantId: tenant._id,
      action: 'TENANT_SUSPENDED',
      resourceType: 'Tenant',
      resourceId: tenant._id.toString(),
      requestId: adminUser.requestId,
      ipAddress: adminUser.ipAddress,
      userAgent: adminUser.userAgent,
      metadata: { reason }
    });

    void NotificationService.trigger({
      tenantId: tenant._id,
      category: NotificationCategory.SUBSCRIPTION,
      eventType: 'TENANT_SUSPENDED',
      priority: NotificationPriority.CRITICAL,
      title: `Business Account Suspended`,
      message: `${tenant.name} has been suspended. Reason: ${reason}`,
      actionUrl: '/settings',
      entityType: 'Tenant',
      entityId: tenant._id.toString(),
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER, TenantRole.ADMIN] }
    });

    return {
      tenantId: tenant._id,
      status: tenant.status,
      suspension: tenant.suspension,
      message: 'Business tenant has been suspended.'
    };
  }

  /**
   * Reactivate a suspended business tenant
   */
  public static async reactivateTenant(
    tenantId: string | Types.ObjectId,
    adminUser: { id: string; email: string; ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const tenant = await TenantModel.findById(tenantId);
    if (!tenant) {
      throw new NotFoundError('Business tenant not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    tenant.status = TenantStatus.ACTIVE;
    tenant.suspension = {
      isSuspended: false,
      reason: undefined,
      reactivatedAt: new Date()
    };

    await tenant.save();

    await AuditService.log({
      actorId: adminUser.id,
      actorType: 'SUPER_ADMIN',
      tenantId: tenant._id,
      action: 'TENANT_REACTIVATED',
      resourceType: 'Tenant',
      resourceId: tenant._id.toString(),
      requestId: adminUser.requestId,
      ipAddress: adminUser.ipAddress,
      userAgent: adminUser.userAgent
    });

    void NotificationService.trigger({
      tenantId: tenant._id,
      category: NotificationCategory.SUBSCRIPTION,
      eventType: 'TENANT_REACTIVATED',
      priority: NotificationPriority.HIGH,
      title: `Business Account Reactivated`,
      message: `${tenant.name} has been reactivated. Operations are now restored.`,
      actionUrl: '/settings',
      entityType: 'Tenant',
      entityId: tenant._id.toString(),
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER, TenantRole.ADMIN] }
    });

    return {
      tenantId: tenant._id,
      status: tenant.status,
      message: 'Business tenant has been reactivated successfully.'
    };
  }

  /**
   * Get subscription details for a specific tenant
   */
  public static async getTenantSubscription(tenantId: string | Types.ObjectId) {
    const tId = new Types.ObjectId(tenantId.toString());
    const subscription = await SaasSubscriptionModel.findOne({ tenantId: tId }).sort({ createdAt: -1 });
    if (!subscription) {
      throw new NotFoundError('Subscription not found for this tenant', ErrorCodes.SUBSCRIPTION_NOT_FOUND);
    }

    const plan = await SaasPlanModel.findOne({ planId: subscription.planId });
    return { subscription, plan };
  }

  /**
   * Manually adjust a tenant subscription (tier, expiration extension, status).
   */
  public static async adjustTenantSubscription(
    tenantId: string | Types.ObjectId,
    input: IAdjustSubscriptionInput,
    adminUser: { id: string; email: string; ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const subscription = await SaasSubscriptionModel.findOne({ tenantId: tId }).sort({ createdAt: -1 });
    if (!subscription) {
      throw new NotFoundError('Subscription not found for this tenant', ErrorCodes.SUBSCRIPTION_NOT_FOUND);
    }

    const previousPeriodEnd = subscription.currentPeriodEnd;
    const previousPlanId = subscription.planId;
    const previousStatus = subscription.status;

    if (input.planTier) {
      subscription.planId = input.planTier.toLowerCase().trim();
    }

    if (input.extendDays && input.extendDays > 0) {
      const baseDate = subscription.currentPeriodEnd > new Date() ? subscription.currentPeriodEnd : new Date();
      subscription.currentPeriodEnd = new Date(baseDate.getTime() + input.extendDays * 24 * 60 * 60 * 1000);
      subscription.endDate = subscription.currentPeriodEnd;
    }

    if (input.status) {
      subscription.status = input.status;
    }

    await subscription.save();

    await AuditService.log({
      actorId: adminUser.id,
      actorType: 'SUPER_ADMIN',
      tenantId: tId,
      action: 'SUBSCRIPTION_MANUALLY_ADJUSTED',
      resourceType: 'SaasSubscription',
      resourceId: subscription._id.toString(),
      requestId: adminUser.requestId,
      ipAddress: adminUser.ipAddress,
      userAgent: adminUser.userAgent,
      metadata: {
        reason: input.reason,
        previousPlanId,
        newPlanId: subscription.planId,
        previousPeriodEnd,
        newPeriodEnd: subscription.currentPeriodEnd,
        previousStatus,
        newStatus: subscription.status
      }
    });

    return {
      subscription,
      message: 'Subscription has been successfully adjusted.'
    };
  }

  /**
   * List platform audit logs with filtering and pagination.
   */
  public static async listAuditLogs(query: IListAuditLogsQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter: any = {};

    if (query.action) {
      filter.action = query.action;
    }

    if (query.actorType) {
      filter.actorType = query.actorType;
    }

    if (query.resourceType) {
      filter.resourceType = query.resourceType;
    }

    if (query.tenantId) {
      filter.tenantId = new Types.ObjectId(query.tenantId);
    }

    if (query.startDate || query.endDate) {
      filter.createdAt = {};
      if (query.startDate) filter.createdAt.$gte = new Date(query.startDate);
      if (query.endDate) filter.createdAt.$lte = new Date(query.endDate);
    }

    const [logs, total] = await Promise.all([
      AuditLogModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AuditLogModel.countDocuments(filter)
    ]);

    const sanitizedLogs = logs.map((log: any) => {
      if (log.metadata && typeof log.metadata === 'object') {
        const { token, password, otp, secret, ...safeMetadata } = log.metadata;
        return { ...log, metadata: safeMetadata };
      }
      return log;
    });

    return {
      data: sanitizedLogs,
      total,
      page,
      pageSize: limit,
      totalPages: Math.ceil(total / limit)
    };
  }

  /**
   * List active and recent sessions for the current Super Admin user.
   */
  public static async listAdminSessions(userId: string) {
    const sessions = await SessionModel.find({
      userId: new Types.ObjectId(userId),
      tenantId: null
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('-refreshTokenHash -previousRefreshTokenHash')
      .lean();

    return sessions;
  }

  /**
   * List all platform SaaS subscriptions with business and owner details.
   */
  public static async listSubscriptions(query: {
    page?: number;
    limit?: number;
    search?: string;
    status?: SubscriptionStatus;
    planId?: string;
  }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter: any = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.planId) {
      filter.planId = query.planId.toLowerCase().trim();
    }
    if (query.search) {
      const sanitized = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const tenants = await TenantModel.find({
        $or: [
          { name: { $regex: sanitized, $options: 'i' } },
          { slug: { $regex: sanitized, $options: 'i' } }
        ]
      })
        .select('_id')
        .lean();
      filter.tenantId = { $in: tenants.map((t) => t._id) };
    }

    const [subscriptions, total] = await Promise.all([
      SaasSubscriptionModel.find(filter)
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate({
          path: 'tenantId',
          select: 'name slug category status ownerUserId',
          populate: { path: 'ownerUserId', select: 'name email phone' }
        })
        .lean(),
      SaasSubscriptionModel.countDocuments(filter)
    ]);

    return {
      data: subscriptions,
      total,
      page,
      pageSize: limit,
      totalPages: Math.ceil(total / limit)
    };
  }

  /**
   * Retrieve subscription event history for a specific tenant.
   */
  public static async getSubscriptionHistory(tenantId: string) {
    const tId = new Types.ObjectId(tenantId);
    const events = await SubscriptionEventModel.find({ tenantId: tId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return events;
  }

  /**
   * Platform-level payment & revenue overview, strictly separating
   * platform SaaS subscription revenue from client businesses' customer collections.
   */
  public static async getPaymentsOverview(query: {
    page?: number;
    limit?: number;
    status?: string;
    method?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const txFilter: any = {};
    if (query.status) {
      txFilter.status = query.status;
    }
    if (query.method) {
      txFilter.method = query.method;
    }
    if (query.startDate || query.endDate) {
      txFilter.paymentDate = {};
      if (query.startDate) txFilter.paymentDate.$gte = new Date(query.startDate);
      if (query.endDate) txFilter.paymentDate.$lte = new Date(query.endDate);
    }

    const [
      subscriptionRevenueByPlan,
      recentSubscriptionEvents,
      clientStatusSummary,
      transactions,
      totalTransactions
    ] = await Promise.all([
      SubscriptionEventModel.aggregate([
        {
          $match: {
            eventType: { $in: ['SUBSCRIPTION_PAYMENT_SUCCESS', 'SUBSCRIPTION_UPGRADED'] },
            'metadata.amountPaise': { $gt: 0 }
          }
        },
        {
          $group: {
            _id: { $ifNull: ['$metadata.planId', 'unknown'] },
            totalPaise: { $sum: '$metadata.amountPaise' },
            count: { $sum: 1 }
          }
        },
        { $sort: { totalPaise: -1 } }
      ]),
      SubscriptionEventModel.find({
        eventType: {
          $in: [
            'SUBSCRIPTION_PAYMENT_SUCCESS',
            'SUBSCRIPTION_UPGRADED',
            'SUBSCRIPTION_CHECKOUT_INITIATED',
            'SUBSCRIPTION_PAYMENT_FAILED'
          ]
        }
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .populate('tenantId', 'name slug')
        .lean(),
      PaymentModel.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalPaise: { $sum: '$totalAmount' },
            refundedPaise: { $sum: '$refundedAmount' }
          }
        }
      ]),
      PaymentModel.find(txFilter)
        .sort({ paymentDate: -1 })
        .skip(skip)
        .limit(limit)
        .populate('tenantId', 'name slug')
        .populate('customerId', 'name phone email')
        .select('-gateway.rawResponse -gateway.signature')
        .lean(),
      PaymentModel.countDocuments(txFilter)
    ]);

    const platformSubscriptionRevenuePaise = subscriptionRevenueByPlan.reduce(
      (acc, item) => acc + (item.totalPaise || 0),
      0
    );

    const statusTotals = {
      successfulCount: 0,
      successfulPaise: 0,
      failedCount: 0,
      failedPaise: 0,
      pendingCount: 0,
      pendingPaise: 0,
      refundedCount: 0,
      refundedPaise: 0
    };

    for (const row of clientStatusSummary) {
      if (row._id === PaymentStatus.SUCCESS) {
        statusTotals.successfulCount += row.count;
        statusTotals.successfulPaise += row.totalPaise;
      } else if (row._id === PaymentStatus.FAILED) {
        statusTotals.failedCount += row.count;
        statusTotals.failedPaise += row.totalPaise;
      } else if (row._id === PaymentStatus.PENDING) {
        statusTotals.pendingCount += row.count;
        statusTotals.pendingPaise += row.totalPaise;
      } else if (row._id === PaymentStatus.REFUNDED || row._id === PaymentStatus.PARTIALLY_REFUNDED) {
        statusTotals.refundedCount += row.count;
        statusTotals.refundedPaise += row.refundedPaise || row.totalPaise;
      }
    }

    return {
      platformSubscriptionRevenue: {
        currency: 'INR',
        unit: 'paise',
        totalPaise: platformSubscriptionRevenuePaise,
        byPlan: subscriptionRevenueByPlan.map((p) => ({
          planId: p._id,
          totalPaise: p.totalPaise,
          count: p.count
        })),
        recentEvents: recentSubscriptionEvents
      },
      clientCustomerCollections: {
        currency: 'INR',
        unit: 'paise',
        summary: statusTotals,
        transactions: {
          data: transactions,
          total: totalTransactions,
          page,
          pageSize: limit,
          totalPages: Math.ceil(totalTransactions / limit)
        }
      }
    };
  }
}
