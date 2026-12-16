import mongoose, { Types } from 'mongoose';
import { AuthRepository } from './auth.repository';
import { CryptoUtil } from '../../shared/utils/crypto';
import { JwtUtil } from '../../shared/utils/jwt';
import { env } from '../../config/env';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';
import { EmailService } from '../../integrations/email/email.service';
import { renderOtpEmail } from '../../integrations/email/templates/otpTemplate';
import { renderWelcomeEmail } from '../../integrations/email/templates/welcomeTemplate';
import { AuditService } from '../../shared/audit/audit.service';
import { TenantModel } from '../tenants/tenant.model';
import { TenantMembershipModel } from '../tenants/tenantMembership.model';
import { BranchModel } from '../branches/branch.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { SubscriptionEventModel } from '../subscriptions/subscriptionEvent.model';
import { PendingRegistrationModel } from './pendingRegistration.model';
import { OtpVerificationModel } from './otpVerification.model';
import { UserModel } from '../users/user.model';
import { PlatformRole, TenantRole } from '../../shared/enums/roles.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { PlanType, SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';
import {
  AppError,
  AuthenticationError,
  ConflictError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { RegisterInput } from './auth.validation';
import { logger } from '../../observability/logger';

export class AuthService {
  /**
   * Helper to slugify a business name safely
   */
  public static generateSlug(name: string): string {
    const baseSlug = name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .substring(0, 40);
    const suffix = Math.random().toString(36).substring(2, 6);
    return `${baseSlug}-${suffix}`;
  }

  /**
   * Business Registration: Persists registration details upfront and issues OTP
   */
  public static async register(
    input: RegisterInput,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(input.email);

    // Check if user already exists and is verified
    const existingUser = await AuthRepository.findUserByEmail(normalizedEmail);
    if (existingUser && existingUser.isEmailVerified) {
      throw new ConflictError(
        'An account with this email address already exists. Please log in.',
        ErrorCodes.RESOURCE_CONFLICT
      );
    }

    // Persist full registration details upfront so verification does not depend on client resending data
    await PendingRegistrationModel.findOneAndUpdate(
      { email: normalizedEmail },
      {
        $set: {
          name: input.name,
          email: normalizedEmail,
          phone: input.phone,
          businessName: input.businessName,
          businessCategory: input.businessCategory,
          address: input.address,
          description: input.description,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
        }
      },
      { upsert: true, returnDocument: 'after' }
    );

    // Create or update pending user
    const user = await AuthRepository.createOrUpdatePendingUser({
      name: input.name,
      email: normalizedEmail,
      phone: input.phone
    });

    // Generate 6-digit OTP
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
      purpose: OtpPurpose.REGISTRATION,
      expiresAt,
      resendCooldownUntil,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    // Send OTP via configured email service
    const emailContent = renderOtpEmail({
      recipientName: input.name,
      otp: rawOtp,
      purpose: 'Registration',
      expiryMinutes: env.OTP_EXPIRY_MINUTES
    });

    await EmailService.send(
      {
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text
      },
      'REGISTRATION_OTP'
    );

    // Record audit event
    await AuditService.log({
      actorId: user._id,
      actorType: 'USER',
      action: 'BUSINESS_REGISTRATION_INITIATED',
      resourceType: 'User',
      resourceId: user._id.toString(),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: { businessName: input.businessName, category: input.businessCategory }
    });

    return {
      email: normalizedEmail,
      message: 'Verification code sent to your email address'
    };
  }

  /**
   * Verify Registration Email & Complete Business Onboarding
   * Accepts ONLY email and OTP.
   * Atomic OTP consumption + MongoDB Transaction for tenant provisioning + Recoverable error on failure.
   */
  public static async verifyEmail(
    email: string,
    otp: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);

    const activeOtp = await AuthRepository.findLatestOtp(
      normalizedEmail,
      OtpPurpose.REGISTRATION
    );

    if (!activeOtp) {
      throw new ValidationError(
        'No active verification code found for this email. Please request a new code.',
        { code: ErrorCodes.AUTH_OTP_INVALID }
      );
    }

    // Check expiration
    if (new Date() > activeOtp.expiresAt) {
      throw new ValidationError(
        'Verification code has expired. Please request a new code.',
        { code: ErrorCodes.AUTH_OTP_EXPIRED }
      );
    }

    // Check attempt limits
    if (activeOtp.attempts >= env.OTP_MAX_ATTEMPTS) {
      throw new AppError(
        400,
        'Maximum verification attempts exceeded. Please request a new code.',
        ErrorCodes.AUTH_OTP_MAX_ATTEMPTS
      );
    }

    // Verify hash with constant-time check
    const isValid = CryptoUtil.verifyOtpHash(otp, normalizedEmail, activeOtp.otpHash);
    if (!isValid) {
      await AuthRepository.incrementOtpAttempts(activeOtp._id);
      const remainingAttempts = env.OTP_MAX_ATTEMPTS - (activeOtp.attempts + 1);
      throw new ValidationError(
        `Invalid verification code. ${Math.max(0, remainingAttempts)} attempts remaining.`,
        { code: ErrorCodes.AUTH_OTP_INVALID, remainingAttempts }
      );
    }

    // Atomic OTP consumption
    const consumedOtp = await OtpVerificationModel.findOneAndUpdate(
      { _id: activeOtp._id, isUsed: false },
      { $set: { isUsed: true, usedAt: new Date() } },
      { returnDocument: 'after' }
    );

    if (!consumedOtp) {
      throw new ValidationError(
        'Verification code has already been verified or invalidated.',
        { code: ErrorCodes.AUTH_OTP_INVALID }
      );
    }

    // Find pending user
    const user = await AuthRepository.findUserByEmail(normalizedEmail);
    if (!user) {
      await OtpVerificationModel.findByIdAndUpdate(activeOtp._id, { $set: { isUsed: false } });
      throw new AuthenticationError('User account not found', ErrorCodes.AUTH_USER_NOT_FOUND);
    }

    // Find persisted onboarding details
    const pendingReg = await PendingRegistrationModel.findOne({ email: normalizedEmail });
    let existingTenant = await TenantModel.findOne({ ownerUserId: user._id });

    if (!pendingReg && !existingTenant) {
      // Revert OTP usage so user can re-register or retry
      await OtpVerificationModel.findByIdAndUpdate(activeOtp._id, { $set: { isUsed: false } });
      throw new ValidationError(
        'Registration details not found or expired. Please submit registration again.',
        { code: ErrorCodes.RESOURCE_NOT_FOUND }
      );
    }

    // Execute atomic provisioning inside a MongoDB session/transaction
    const mongoSession = await mongoose.startSession();
    let tenant: any;
    let membership: any;
    let isNewProvisioning = false;

    try {
      const clientTopologyType = (mongoose.connection as any).client?.topology?.description?.type;
      const canUseTransactions = Boolean(
        clientTopologyType && clientTopologyType !== 'Single'
      );

      const executeProvisioning = async (sess?: mongoose.ClientSession) => {
        const opts = sess ? { session: sess } : {};

        // 1. Mark user active & verified
        await UserModel.findByIdAndUpdate(
          user._id,
          { $set: { isEmailVerified: true, status: 'ACTIVE' } },
          { returnDocument: 'after', ...opts }
        );

        // 2. Idempotent Tenant Creation
        tenant = await TenantModel.findOne({ ownerUserId: user._id }, null, opts);
        if (!tenant && pendingReg) {
          isNewProvisioning = true;
          const slug = this.generateSlug(pendingReg.businessName);
          const [createdTenant] = await TenantModel.create(
            [
              {
                name: pendingReg.businessName,
                slug,
                category: pendingReg.businessCategory,
                ownerUserId: user._id,
                status: TenantStatus.ACTIVE,
                address: pendingReg.address,
                description: pendingReg.description
              }
            ],
            opts
          );
          tenant = createdTenant;
        }

        // 3. Idempotent Membership Creation
        membership = await TenantMembershipModel.findOne(
          { userId: user._id, tenantId: tenant._id },
          null,
          opts
        );
        if (!membership) {
          const [createdMembership] = await TenantMembershipModel.create(
            [
              {
                userId: user._id,
                tenantId: tenant._id,
                role: TenantRole.OWNER,
                status: 'ACTIVE'
              }
            ],
            opts
          );
          membership = createdMembership;
        }

        // 4. Idempotent Default Branch Creation
        let branch = await BranchModel.findOne(
          { tenantId: tenant._id, isDefault: true },
          null,
          opts
        );
        if (!branch) {
          await BranchModel.create(
            [
              {
                tenantId: tenant._id,
                name: 'Main Branch',
                isDefault: true,
                address: pendingReg?.address || tenant.address,
                status: 'ACTIVE'
              }
            ],
            opts
          );
        }

        // 5. Idempotent 30-Day Free Trial Subscription
        let subscription = await SaasSubscriptionModel.findOne(
          { tenantId: tenant._id },
          null,
          opts
        );
        if (!subscription) {
          const now = new Date();
          const trialDurationDays = 30;
          const trialEndsAt = new Date(now.getTime() + trialDurationDays * 24 * 60 * 60 * 1000);

          const [createdSub] = await SaasSubscriptionModel.create(
            [
              {
                tenantId: tenant._id,
                planId: 'free-trial',
                planType: PlanType.TRIAL,
                status: SubscriptionStatus.TRIAL,
                startDate: now,
                endDate: trialEndsAt,
                trialEndsAt,
                currentPeriodStart: now,
                currentPeriodEnd: trialEndsAt,
                autoRenew: false,
                remindersSent: []
              }
            ],
            opts
          );

          await SubscriptionEventModel.create(
            [
              {
                tenantId: tenant._id,
                subscriptionId: createdSub._id,
                eventType: 'TRIAL_ACTIVATED',
                metadata: { trialDurationDays, trialEndsAt }
              }
            ],
            opts
          );
        }

        // 6. Clean up pending registration once successfully provisioned
        await PendingRegistrationModel.deleteOne({ email: normalizedEmail }, opts);
      };

      if (canUseTransactions) {
        await mongoSession.withTransaction(async () => {
          await executeProvisioning(mongoSession);
        });
      } else {
        await executeProvisioning();
      }
    } catch (err: unknown) {
      // Revert OTP usage so that the user can retry verification without being locked out
      await OtpVerificationModel.findByIdAndUpdate(activeOtp._id, { $set: { isUsed: false } });
      logger.error({ err, email: normalizedEmail }, 'Database transaction failed during business onboarding');
      throw new AppError(
        500,
        'Failed to provision business workspace due to a database transaction error. Your verification code remains valid for retry.',
        ErrorCodes.DATABASE_ERROR,
        err instanceof Error ? err.message : null
      );
    } finally {
      await mongoSession.endSession();
    }

    // Send welcome email asynchronously
    if (isNewProvisioning && pendingReg) {
      const welcomeMail = renderWelcomeEmail({
        ownerName: user.name,
        businessName: tenant.name,
        trialDurationDays: 30
      });

      EmailService.send(
        {
          to: normalizedEmail,
          subject: welcomeMail.subject,
          html: welcomeMail.html,
          text: welcomeMail.text
        },
        'WELCOME_ONBOARDING'
      ).catch((e) => logger.warn({ err: e }, 'Async welcome email delivery failed'));
    }

    // Create session (24h absolute lifetime)
    const rawRefreshToken = CryptoUtil.generateRefreshToken();
    const refreshTokenHash = CryptoUtil.hashRefreshToken(rawRefreshToken);
    const sessionExpiresAt = new Date(
      Date.now() + env.SESSION_MAX_LIFETIME_HOURS * 60 * 60 * 1000
    );

    const session = await AuthRepository.createSession({
      userId: user._id,
      tenantId: tenant._id,
      refreshTokenHash,
      expiresAt: sessionExpiresAt,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    // Generate short-lived access token (15m)
    const accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: tenant._id.toString(),
      role: TenantRole.OWNER
    });

    await AuditService.log({
      actorId: user._id,
      actorType: 'USER',
      tenantId: tenant._id,
      action: 'BUSINESS_ONBOARDED_SUCCESS',
      resourceType: 'Tenant',
      resourceId: tenant._id.toString(),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    void NotificationService.trigger({
      category: NotificationCategory.SYSTEM,
      eventType: 'NEW_TENANT_REGISTERED',
      priority: NotificationPriority.MEDIUM,
      title: `New Business Registered: ${tenant.name}`,
      message: `${user.name} (${tenant.category}) completed onboarding for ${tenant.name}.`,
      actionUrl: '/super-admin',
      entityType: 'Tenant',
      entityId: tenant._id.toString(),
      idempotencyKey: `sa_new_tenant_${tenant._id.toString()}`,
      target: { type: 'SUPER_ADMIN' }
    });

    return {
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        status: user.status
      },
      tenant: {
        id: tenant._id,
        name: tenant.name,
        slug: tenant.slug,
        category: tenant.category,
        status: tenant.status
      },
      role: TenantRole.OWNER,
      accessToken,
      refreshToken: rawRefreshToken,
      session: {
        id: session._id,
        expiresAt: session.expiresAt
      }
    };
  }

  /**
   * Request Login OTP
   */
  public static async requestLoginOtp(
    email: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);
    const user = await AuthRepository.findUserByEmail(normalizedEmail);

    // If user exists and is active, generate and dispatch OTP
    if (user && user.isEmailVerified && user.status === 'ACTIVE') {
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
        purpose: OtpPurpose.LOGIN,
        expiresAt,
        resendCooldownUntil,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent
      });

      const emailContent = renderOtpEmail({
        recipientName: user.name,
        otp: rawOtp,
        purpose: 'Login',
        expiryMinutes: env.OTP_EXPIRY_MINUTES
      });

      await EmailService.send(
        {
          to: normalizedEmail,
          subject: emailContent.subject,
          html: emailContent.html,
          text: emailContent.text
        },
        'LOGIN_OTP'
      );

      await AuditService.log({
        actorId: user._id,
        actorType: 'USER',
        action: 'LOGIN_OTP_REQUESTED',
        resourceType: 'User',
        resourceId: user._id.toString(),
        requestId: metadata.requestId,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent
      });
    } else if (user && user.status === 'SUSPENDED') {
      throw new AuthenticationError(
        'Your user account has been suspended. Please contact platform support.',
        ErrorCodes.AUTH_USER_SUSPENDED
      );
    }

    // Security best practice: Consistent generic message to prevent email enumeration
    return {
      message: 'If an active account is registered with this email, a verification code has been dispatched.'
    };
  }

  /**
   * Verify Login OTP
   */
  public static async verifyLoginOtp(
    email: string,
    otp: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);

    const activeOtp = await AuthRepository.findLatestOtp(
      normalizedEmail,
      OtpPurpose.LOGIN
    );

    if (!activeOtp) {
      throw new ValidationError(
        'No active verification code found for this login request.',
        { code: ErrorCodes.AUTH_OTP_INVALID }
      );
    }

    if (new Date() > activeOtp.expiresAt) {
      throw new ValidationError('Verification code has expired.', {
        code: ErrorCodes.AUTH_OTP_EXPIRED
      });
    }

    if (activeOtp.attempts >= env.OTP_MAX_ATTEMPTS) {
      throw new AppError(
        400,
        'Maximum verification attempts reached. Please request a new code.',
        ErrorCodes.AUTH_OTP_MAX_ATTEMPTS
      );
    }

    const isValid = CryptoUtil.verifyOtpHash(otp, normalizedEmail, activeOtp.otpHash);
    if (!isValid) {
      await AuthRepository.incrementOtpAttempts(activeOtp._id);
      const remainingAttempts = env.OTP_MAX_ATTEMPTS - (activeOtp.attempts + 1);
      throw new ValidationError(
        `Invalid verification code. ${Math.max(0, remainingAttempts)} attempts remaining.`,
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

    const user = await AuthRepository.findUserByEmail(normalizedEmail);
    if (!user || user.status !== 'ACTIVE') {
      throw new AuthenticationError('Account inactive or not found', ErrorCodes.AUTH_USER_NOT_FOUND);
    }

    // Find active tenant membership
    const membership = await TenantMembershipModel.findOne({
      userId: user._id,
      status: 'ACTIVE'
    });

    const tenant = membership ? await TenantModel.findById(membership.tenantId) : null;

    // Create session (24h absolute lifetime)
    const rawRefreshToken = CryptoUtil.generateRefreshToken();
    const refreshTokenHash = CryptoUtil.hashRefreshToken(rawRefreshToken);
    const sessionExpiresAt = new Date(
      Date.now() + env.SESSION_MAX_LIFETIME_HOURS * 60 * 60 * 1000
    );

    const session = await AuthRepository.createSession({
      userId: user._id,
      tenantId: tenant ? tenant._id : null,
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
      tenantId: tenant ? tenant._id.toString() : undefined,
      role: membership ? membership.role : undefined
    });

    await AuditService.log({
      actorId: user._id,
      actorType: 'USER',
      tenantId: tenant ? tenant._id : undefined,
      action: 'LOGIN_SUCCESS',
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
        phone: user.phone,
        status: user.status
      },
      tenant: tenant
        ? {
            id: tenant._id,
            name: tenant.name,
            slug: tenant.slug,
            category: tenant.category,
            status: tenant.status
          }
        : null,
      role: membership ? membership.role : null,
      accessToken,
      refreshToken: rawRefreshToken,
      session: {
        id: session._id,
        expiresAt: session.expiresAt
      }
    };
  }

  /**
   * Resend OTP with cooldown enforcement
   */
  public static async resendOtp(
    email: string,
    purpose: OtpPurpose,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);

    const latestOtp = await AuthRepository.findLatestOtp(normalizedEmail, purpose);
    const now = new Date();

    if (latestOtp && now < latestOtp.resendCooldownUntil) {
      const waitSeconds = Math.ceil((latestOtp.resendCooldownUntil.getTime() - now.getTime()) / 1000);
      throw new AppError(
        429,
        `Please wait ${waitSeconds} seconds before requesting a new verification code.`,
        ErrorCodes.AUTH_OTP_COOLDOWN,
        { waitSeconds }
      );
    }

    const rawOtp = CryptoUtil.generateOtp();
    const otpHash = CryptoUtil.hashOtp(rawOtp, normalizedEmail);

    const expiresAt = new Date(now.getTime() + env.OTP_EXPIRY_MINUTES * 60 * 1000);
    const resendCooldownUntil = new Date(
      now.getTime() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000
    );

    await AuthRepository.createOtpVerification({
      email: normalizedEmail,
      otpHash,
      purpose,
      expiresAt,
      resendCooldownUntil,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });

    const purposeLabel =
      purpose === OtpPurpose.REGISTRATION
        ? 'Registration'
        : purpose === OtpPurpose.SUPER_ADMIN_LOGIN
        ? 'Super Admin Authentication'
        : 'Login';

    const emailContent = renderOtpEmail({
      otp: rawOtp,
      purpose: purposeLabel,
      expiryMinutes: env.OTP_EXPIRY_MINUTES
    });

    await EmailService.send(
      {
        to: normalizedEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text
      },
      `${purpose}_OTP_RESEND`
    );

    return {
      message: 'A fresh verification code has been dispatched to your email address.'
    };
  }

  /**
   * Refresh Token with Rotation & Reuse Detection
   */
  public static async refreshToken(
    rawRefreshToken: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
      throw new AuthenticationError('Refresh token required', ErrorCodes.AUTH_UNAUTHORIZED);
    }

    const tokenHash = CryptoUtil.hashRefreshToken(rawRefreshToken);
    let session = await AuthRepository.findSessionByTokenHash(tokenHash);

    if (!session) {
      // Check if this token was a previously rotated token (Token Reuse Attack!)
      const previousSession = await AuthRepository.findSessionByPreviousTokenHash(tokenHash);
      if (previousSession) {
        await AuthRepository.revokeAllUserSessions(
          previousSession.userId,
          'SECURITY_BREACH_REUSED_PREVIOUS_TOKEN'
        );
        await AuditService.log({
          actorId: previousSession.userId,
          actorType: 'USER',
          action: 'SECURITY_ALERT_REFRESH_TOKEN_REUSE',
          resourceType: 'Session',
          resourceId: previousSession._id.toString(),
          requestId: metadata.requestId,
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
          metadata: { reason: 'Previous rotated token reuse detected. Revoking all sessions.' }
        });
        throw new AuthenticationError(
          'Security violation: Refresh token reuse detected. All sessions terminated.',
          ErrorCodes.AUTH_TOKEN_REUSED
        );
      }
      throw new AuthenticationError('Invalid refresh token', ErrorCodes.AUTH_TOKEN_INVALID);
    }

    if (session.isRevoked) {
      // Token reuse on an explicitly revoked session!
      await AuthRepository.revokeAllUserSessions(
        session.userId,
        'SECURITY_BREACH_REUSED_REVOKED_TOKEN'
      );
      throw new AuthenticationError(
        'Security violation: Refresh token reuse detected. All sessions terminated.',
        ErrorCodes.AUTH_TOKEN_REUSED
      );
    }

    // Check absolute 24-hour lifetime
    const now = new Date();
    if (now > session.expiresAt) {
      await AuthRepository.revokeSession(session._id, 'ABSOLUTE_LIFETIME_EXPIRED');
      throw new AuthenticationError(
        'Your 24-hour session has expired. Please log in again using email OTP.',
        ErrorCodes.AUTH_SESSION_EXPIRED
      );
    }

    const user = await AuthRepository.findUserById(session.userId);
    if (!user || user.status !== 'ACTIVE') {
      await AuthRepository.revokeSession(session._id, 'USER_INACTIVE');
      throw new AuthenticationError('User account inactive or not found', ErrorCodes.AUTH_USER_NOT_FOUND);
    }

    // Refresh Token Rotation: Generate new token and replace hash
    // CRITICAL REQUIREMENT: Do NOT extend session.expiresAt! It remains bounded by 24h absolute lifetime.
    const newRawRefreshToken = CryptoUtil.generateRefreshToken();
    const newHash = CryptoUtil.hashRefreshToken(newRawRefreshToken);

    await AuthRepository.rotateSessionToken(session._id, newHash, tokenHash);

    // Get current role if tenant membership exists, or preserve SUPER_ADMIN platform role
    let role: string | undefined;
    if (session.tenantId) {
      const membership = await TenantMembershipModel.findOne({
        userId: user._id,
        tenantId: session.tenantId,
        status: 'ACTIVE'
      });
      role = membership?.role;
    } else if (user.platformRole === PlatformRole.SUPER_ADMIN) {
      role = PlatformRole.SUPER_ADMIN;
    }

    const newAccessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: session.tenantId ? session.tenantId.toString() : undefined,
      role
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRawRefreshToken,
      session: {
        id: session._id,
        expiresAt: session.expiresAt
      }
    };
  }

  /**
   * Logout from current session
   */
  public static async logout(
    sessionId: string | Types.ObjectId,
    metadata: { userId?: string; requestId?: string; ipAddress?: string; userAgent?: string }
  ) {
    await AuthRepository.revokeSession(sessionId, 'USER_LOGOUT');
    await AuditService.log({
      actorId: metadata.userId,
      actorType: 'USER',
      action: 'LOGOUT',
      resourceType: 'Session',
      resourceId: String(sessionId),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });
    return { message: 'Logged out successfully' };
  }

  /**
   * Logout from all devices
   */
  public static async logoutAll(
    userId: string | Types.ObjectId,
    metadata: { requestId?: string; ipAddress?: string; userAgent?: string }
  ) {
    await AuthRepository.revokeAllUserSessions(userId, 'USER_LOGOUT_ALL_DEVICES');
    await AuditService.log({
      actorId: String(userId),
      actorType: 'USER',
      action: 'LOGOUT_ALL_DEVICES',
      resourceType: 'User',
      resourceId: String(userId),
      requestId: metadata.requestId,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent
    });
    return { message: 'Logged out from all devices successfully' };
  }
}
