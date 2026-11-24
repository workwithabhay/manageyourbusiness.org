import { Types } from 'mongoose';
import { env } from '../../config/env';
import { UserModel } from '../users/user.model';
import { AuthRepository } from '../auth/auth.repository';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';
import { CryptoUtil } from '../../shared/utils/crypto';
import { JwtUtil } from '../../shared/utils/jwt';
import { PlatformRole } from '../../shared/enums/roles.enum';
import { EmailService } from '../../integrations/email/email.service';
import { renderOtpEmail } from '../../integrations/email/templates/otpTemplate';
import { AuditService } from '../../shared/audit/audit.service';
import { TenantModel } from '../tenants/tenant.model';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import {
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export class SuperAdminService {
  /**
   * Request Super Admin Login OTP
   * Strictest validation: Must match server-side configured SUPER_ADMIN_EMAIL
   */
  public static async requestLoginOtp(
    email: string,
    metadata: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const normalizedEmail = CryptoUtil.normalizeEmail(email);
    const allowlistedEmail = CryptoUtil.normalizeEmail(env.SUPER_ADMIN_EMAIL);

    if (normalizedEmail !== allowlistedEmail) {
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
    const allowlistedEmail = CryptoUtil.normalizeEmail(env.SUPER_ADMIN_EMAIL);

    if (normalizedEmail !== allowlistedEmail) {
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

    // Create session (24h absolute lifetime)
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

    return {
      tenantId: tenant._id,
      status: tenant.status,
      message: 'Business tenant has been reactivated successfully.'
    };
  }
}
