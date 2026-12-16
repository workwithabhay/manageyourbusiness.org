import crypto from 'crypto';
import { Types } from 'mongoose';
import { CustomerDeviceModel, DeviceEnrollmentCodeModel, ICustomerDevice } from './customerDevice.model';
import { AttendanceModel } from './attendance.model';
import { AttendanceQrService } from './attendanceQr.service';
import { AttendanceService } from './attendance.service';
import { CustomerModel } from '../customers/customer.model';
import { BranchModel } from '../branches/branch.model';
import { TenantModel } from '../tenants/tenant.model';
import { AuthRepository } from '../auth/auth.repository';
import { CryptoUtil } from '../../shared/utils/crypto';
import { GeolocationUtil } from '../../shared/utils/geolocation';
import { EmailService } from '../../integrations/email/email.service';
import { renderOtpEmail } from '../../integrations/email/templates/otpTemplate';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';
import { env } from '../../config/env';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';
import {
  AttendanceMethod,
  AttendanceStatus,
  TenantAttendancePolicy
} from '../../shared/enums/attendance.enum';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export const DEVICE_COOKIE_NAME = 'mk_device_token';

export class CustomerDeviceService {
  private static hashDeviceToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
  }

  private static generateDeviceTokenPair(): { rawToken: string; tokenHash: string } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashDeviceToken(rawToken);
    return { rawToken, tokenHash };
  }

  private static formatAttendanceDate(date: Date, timezone = 'Asia/Kolkata'): string {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(date);
    } catch {
      return date.toISOString().split('T')[0];
    }
  }

  /**
   * Step 1 of OTP-based one-time device registration.
   * Resolves tenant exclusively from the scanned Reception QR token.
   */
  public static async requestEnrollmentOtp(
    input: { qrToken: string; email: string },
    metadata?: { ipAddress?: string; userAgent?: string }
  ) {
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);
    const normalizedEmail = input.email.toLowerCase().trim();

    const customer = await CustomerModel.findOne({
      tenantId: qr.tenantId,
      normalizedEmail,
      status: CustomerStatus.ACTIVE
    });

    if (!customer) {
      throw new NotFoundError(
        'No active customer profile found with this email at this business.',
        ErrorCodes.CUSTOMER_NOT_FOUND
      );
    }

    const existingOtp = await AuthRepository.findLatestOtp(normalizedEmail, OtpPurpose.DEVICE_ENROLLMENT);
    if (existingOtp && existingOtp.resendCooldownUntil.getTime() > Date.now()) {
      const waitSeconds = Math.ceil((existingOtp.resendCooldownUntil.getTime() - Date.now()) / 1000);
      throw new AppError(
        429,
        `Please wait ${waitSeconds} seconds before requesting another OTP.`,
        ErrorCodes.AUTH_OTP_RATE_LIMITED
      );
    }

    const rawOtp = CryptoUtil.generateOtp();
    const otpHash = CryptoUtil.hashOtp(rawOtp, normalizedEmail);
    const expiresAt = new Date(Date.now() + env.OTP_EXPIRY_MINUTES * 60 * 1000);
    const resendCooldownUntil = new Date(Date.now() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000);

    await AuthRepository.createOtpVerification({
      email: normalizedEmail,
      otpHash,
      purpose: OtpPurpose.DEVICE_ENROLLMENT,
      expiresAt,
      resendCooldownUntil,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent
    });

    const emailContent = renderOtpEmail({
      recipientName: customer.fullName,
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
      'DEVICE_ENROLLMENT_OTP'
    );

    return {
      message: 'Verification OTP sent to your registered email.',
      expiresInMinutes: env.OTP_EXPIRY_MINUTES,
      cooldownSeconds: env.OTP_RESEND_COOLDOWN_SECONDS
    };
  }

  /**
   * Step 2 of OTP-based one-time device registration.
   * Verifies OTP, revokes prior active devices on replacement, and issues a cryptographic device credential.
   */
  public static async verifyEnrollmentOtp(
    input: {
      qrToken: string;
      email: string;
      otp: string;
      deviceUuid: string;
      deviceLabel?: string;
    },
    metadata?: { ipAddress?: string; userAgent?: string }
  ) {
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);
    const normalizedEmail = input.email.toLowerCase().trim();

    const otpDoc = await AuthRepository.findLatestOtp(normalizedEmail, OtpPurpose.DEVICE_ENROLLMENT);
    if (!otpDoc) {
      throw new AppError(400, 'OTP expired or not found. Please request a new OTP.', ErrorCodes.AUTH_OTP_EXPIRED);
    }
    if (otpDoc.expiresAt.getTime() < Date.now()) {
      throw new AppError(400, 'OTP has expired. Please request a new OTP.', ErrorCodes.AUTH_OTP_EXPIRED);
    }
    if (otpDoc.attempts >= 5) {
      throw new AppError(429, 'Too many failed OTP attempts. Please request a new OTP.', ErrorCodes.AUTH_OTP_MAX_ATTEMPTS);
    }

    const providedHash = CryptoUtil.hashOtp(input.otp.trim(), normalizedEmail);
    if (providedHash !== otpDoc.otpHash) {
      await AuthRepository.incrementOtpAttempts(otpDoc._id);
      throw new AppError(400, 'Invalid verification code.', ErrorCodes.AUTH_OTP_INVALID);
    }

    const marked = await AuthRepository.markOtpUsed(otpDoc._id);
    if (!marked) {
      throw new AppError(400, 'OTP has already been used.', ErrorCodes.AUTH_OTP_INVALID);
    }

    const customer = await CustomerModel.findOne({
      tenantId: qr.tenantId,
      normalizedEmail,
      status: CustomerStatus.ACTIVE
    });
    if (!customer) {
      throw new NotFoundError('Active customer profile not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    return this.createTrustedDeviceForCustomer(
      qr.tenantId,
      qr.branchId,
      customer._id,
      input.deviceUuid,
      input.deviceLabel,
      true,
      metadata
    );
  }

  /**
   * Staff-issued single-use enrollment/replacement code for customers without email or lost phones.
   */
  public static async issueEnrollmentCode(
    tenantId: string | Types.ObjectId,
    customerId: string,
    userId: Types.ObjectId,
    replaceExisting = true
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(customerId)) {
      throw new ValidationError('Invalid customer ID format.');
    }

    const customer = await CustomerModel.findOne({
      _id: new Types.ObjectId(customerId),
      tenantId: tId,
      status: CustomerStatus.ACTIVE
    });
    if (!customer) {
      throw new NotFoundError('Active customer not found in this organization.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    const rawCode = `DEV-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const codeHash = this.hashDeviceToken(rawCode);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

    await DeviceEnrollmentCodeModel.create({
      tenantId: tId,
      customerId: customer._id,
      codeHash,
      replaceExisting,
      expiresAt,
      createdBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'CUSTOMER_DEVICE_ENROLLMENT_CODE_ISSUED',
      resourceType: 'Customer',
      resourceId: customer._id.toString(),
      metadata: { replaceExisting }
    });

    return {
      enrollmentCode: rawCode,
      expiresAt,
      customer: {
        _id: customer._id.toString(),
        fullName: customer.fullName,
        customerCode: customer.customerCode
      }
    };
  }

  /**
   * Redeem staff-issued one-time enrollment code to bind customer device.
   */
  public static async enrollWithCode(
    input: {
      qrToken: string;
      enrollmentCode: string;
      deviceUuid: string;
      deviceLabel?: string;
    },
    metadata?: { ipAddress?: string; userAgent?: string }
  ) {
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);
    const codeHash = this.hashDeviceToken(input.enrollmentCode.toUpperCase());

    const codeDoc = await DeviceEnrollmentCodeModel.findOneAndUpdate(
      {
        tenantId: qr.tenantId,
        codeHash,
        usedAt: { $exists: false },
        expiresAt: { $gt: new Date() }
      },
      { $set: { usedAt: new Date() } },
      { returnDocument: 'before' }
    );

    if (!codeDoc) {
      throw new ValidationError('Invalid, expired, or already used enrollment code.');
    }

    const customer = await CustomerModel.findOne({
      _id: codeDoc.customerId,
      tenantId: qr.tenantId,
      status: CustomerStatus.ACTIVE
    });
    if (!customer) {
      throw new NotFoundError('Active customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    return this.createTrustedDeviceForCustomer(
      qr.tenantId,
      qr.branchId,
      customer._id,
      input.deviceUuid,
      input.deviceLabel,
      codeDoc.replaceExisting,
      metadata
    );
  }

  private static async createTrustedDeviceForCustomer(
    tenantId: Types.ObjectId,
    branchId: Types.ObjectId,
    customerId: Types.ObjectId,
    deviceUuid: string,
    deviceLabel?: string,
    replaceExisting = true,
    metadata?: { userAgent?: string }
  ) {
    const [customer, branch, tenant] = await Promise.all([
      CustomerModel.findById(customerId),
      BranchModel.findById(branchId),
      TenantModel.findById(tenantId)
    ]);

    if (!customer || !branch) {
      throw new NotFoundError('Customer or branch not found.');
    }

    const { rawToken, tokenHash } = this.generateDeviceTokenPair();

    const newDevice = await CustomerDeviceModel.create({
      tenantId,
      customerId,
      deviceUuid: deviceUuid.trim(),
      deviceTokenHash: tokenHash,
      status: 'ACTIVE',
      registeredAt: new Date(),
      deviceLabel: deviceLabel?.trim() || 'Customer Mobile Browser',
      metadata: {
        userAgent: metadata?.userAgent?.slice(0, 300)
      }
    });

    if (replaceExisting) {
      const revoked = await CustomerDeviceModel.updateMany(
        {
          tenantId,
          customerId,
          _id: { $ne: newDevice._id },
          status: 'ACTIVE'
        },
        {
          $set: {
            status: 'REVOKED',
            revokedAt: new Date(),
            revokeReason: 'Replaced by new device registration',
            replacedByDeviceId: newDevice._id
          }
        }
      );

      if (revoked.modifiedCount > 0) {
        await AuditService.log({
          actorId: customerId,
          actorType: 'SYSTEM',
          tenantId,
          action: 'CUSTOMER_DEVICE_REPLACED',
          resourceType: 'CustomerDevice',
          resourceId: newDevice._id.toString(),
          metadata: {
            customerId: customerId.toString(),
            revokedCount: revoked.modifiedCount
          }
        });
      }
    }

    await AuditService.log({
      actorId: customerId,
      actorType: 'SYSTEM',
      tenantId,
      action: 'CUSTOMER_DEVICE_REGISTERED',
      resourceType: 'CustomerDevice',
      resourceId: newDevice._id.toString(),
      metadata: {
        customerId: customerId.toString(),
        branchId: branchId.toString(),
        deviceUuid: newDevice.deviceUuid
      }
    });

    return {
      rawDeviceToken: rawToken,
      device: newDevice.toJSON(),
      customer: {
        _id: customer._id.toString(),
        fullName: customer.fullName,
        customerCode: customer.customerCode
      },
      branch: {
        _id: branch._id.toString(),
        name: branch.name
      },
      tenant: {
        _id: tenant?._id.toString(),
        name: tenant?.name
      }
    };
  }

  /**
   * Checks whether the current browser cookie maps to an ACTIVE registered device.
   */
  public static async getDeviceStatus(rawDeviceToken?: string, qrToken?: string) {
    if (!rawDeviceToken || rawDeviceToken.trim().length < 20) {
      return { registered: false, reason: 'NO_DEVICE_CREDENTIAL' };
    }

    const tokenHash = this.hashDeviceToken(rawDeviceToken);
    const device = await CustomerDeviceModel.findOne({ deviceTokenHash: tokenHash });

    if (!device) {
      return { registered: false, reason: 'DEVICE_NOT_REGISTERED' };
    }
    if (device.status === 'BLOCKED') {
      return { registered: false, reason: 'DEVICE_BLOCKED' };
    }
    if (device.status === 'REVOKED') {
      return { registered: false, reason: 'DEVICE_REVOKED' };
    }

    // If a qrToken is provided, ensure device belongs to that QR's tenant
    if (qrToken && qrToken.trim().length >= 10) {
      try {
        const qr = await AttendanceQrService.verifyQrToken(qrToken);
        if (!qr.tenantId.equals(device.tenantId)) {
          return { registered: false, reason: 'CROSS_TENANT_DEVICE' };
        }
      } catch {
        // Ignore invalid QR here; scan/validate will surface QR error
      }
    }

    const [customer, tenant, openSession] = await Promise.all([
      CustomerModel.findOne({ _id: device.customerId, tenantId: device.tenantId }),
      TenantModel.findById(device.tenantId),
      AttendanceModel.findOne({
        tenantId: device.tenantId,
        customerId: device.customerId,
        status: AttendanceStatus.OPEN
      }).populate('branchId', 'name isDefault')
    ]);

    if (!customer || customer.status !== CustomerStatus.ACTIVE) {
      return { registered: false, reason: 'CUSTOMER_INACTIVE' };
    }

    return {
      registered: true,
      device: device.toJSON(),
      customer: {
        _id: customer._id.toString(),
        fullName: customer.fullName,
        customerCode: customer.customerCode
      },
      tenant: {
        _id: tenant?._id.toString(),
        name: tenant?.name || 'Business'
      },
      currentSession: openSession
        ? {
            ...openSession.toJSON(),
            currentDurationSeconds: Math.max(
              0,
              Math.round((Date.now() - openSession.checkedInAt.getTime()) / 1000)
            )
          }
        : null
    };
  }

  /**
   * Passwordless daily scan: authenticates device cookie, validates Reception QR,
   * checks active OPEN session, and automatically performs CHECK_IN or CHECK_OUT.
   */
  public static async scanWithDevice(
    rawDeviceToken: string | undefined,
    input: {
      qrToken: string;
      latitude?: number;
      longitude?: number;
      accuracy?: number;
      idempotencyKey?: string;
    },
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    if (!rawDeviceToken || rawDeviceToken.trim().length < 20) {
      throw new AppError(
        401,
        'Device not registered. Please contact reception.',
        ErrorCodes.AUTH_UNAUTHORIZED
      );
    }

    // 1. Validate Reception QR first
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);

    // 2. Hash & validate device credential within QR's tenant
    const tokenHash = this.hashDeviceToken(rawDeviceToken);
    const device = await CustomerDeviceModel.findOne({ deviceTokenHash: tokenHash });

    if (!device) {
      throw new AppError(
        401,
        'Device not registered. Please contact reception.',
        ErrorCodes.AUTH_UNAUTHORIZED
      );
    }

    if (!device.tenantId.equals(qr.tenantId)) {
      throw new ForbiddenError(
        'This device is not registered for this business.',
        ErrorCodes.CROSS_TENANT_ACCESS_DENIED
      );
    }

    if (device.status === 'BLOCKED') {
      throw new ForbiddenError(
        'This device has been blocked. Please contact reception.',
        ErrorCodes.AUTH_FORBIDDEN
      );
    }

    if (device.status === 'REVOKED') {
      throw new AppError(
        401,
        'This device registration has been revoked. Please re-register your device.',
        ErrorCodes.AUTH_UNAUTHORIZED
      );
    }

    // 3. Validate Tenant, Branch, and Customer
    const [tenant, branch, customer] = await Promise.all([
      TenantModel.findById(qr.tenantId),
      BranchModel.findOne({ _id: qr.branchId, tenantId: qr.tenantId }),
      CustomerModel.findOne({ _id: device.customerId, tenantId: qr.tenantId })
    ]);

    if (!tenant || tenant.status !== TenantStatus.ACTIVE) {
      throw new ForbiddenError('Business account is not active.');
    }
    if (!branch || branch.status !== 'ACTIVE') {
      throw new NotFoundError('Branch not found or inactive.', ErrorCodes.RESOURCE_NOT_FOUND);
    }
    if (!customer || customer.status !== CustomerStatus.ACTIVE) {
      throw new ValidationError('Customer account is not active for attendance.', {
        code: ErrorCodes.ATTENDANCE_CUSTOMER_INACTIVE
      });
    }

    // 4. Idempotency replay check (covers both check-in and check-out keys)
    if (input.idempotencyKey?.trim()) {
      const key = input.idempotencyKey.trim();
      const existingCheckIn = await AttendanceModel.findOne({
        tenantId: qr.tenantId,
        customerId: customer._id,
        idempotencyKey: key
      });
      if (existingCheckIn) {
        return {
          action: 'CHECK_IN' as const,
          attendance: existingCheckIn,
          customer: { fullName: customer.fullName, customerCode: customer.customerCode },
          branch: { name: branch.name },
          recordedAt: existingCheckIn.checkedInAt,
          isIdempotentReplay: true
        };
      }
      const existingCheckOut = await AttendanceModel.findOne({
        tenantId: qr.tenantId,
        customerId: customer._id,
        checkOutIdempotencyKey: key
      });
      if (existingCheckOut) {
        return {
          action: 'CHECK_OUT' as const,
          attendance: existingCheckOut,
          customer: { fullName: customer.fullName, customerCode: customer.customerCode },
          branch: { name: branch.name },
          recordedAt: existingCheckOut.checkedOutAt || existingCheckOut.updatedAt,
          isIdempotentReplay: true
        };
      }
    }

    // 5. Membership eligibility & Geofence validation
    const attendancePolicy = tenant.attendancePolicy || TenantAttendancePolicy.REQUIRE_ACTIVE_MEMBERSHIP;
    const membershipId = await AttendanceService.evaluateMembershipEligibility(
      qr.tenantId,
      customer._id,
      branch._id,
      attendancePolicy
    );

    const hasCoords = typeof input.latitude === 'number' && typeof input.longitude === 'number';
    const geoResult = GeolocationUtil.validateGeofence(
      branch.geofence || {},
      { latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy },
      true
    );

    // 6. Decide CHECK_IN vs CHECK_OUT from authoritative DB state
    const openSession = await AttendanceModel.findOne({
      tenantId: qr.tenantId,
      customerId: customer._id,
      status: AttendanceStatus.OPEN
    });

    if (!openSession) {
      const now = new Date();
      const attendanceDate = this.formatAttendanceDate(now, tenant.address?.timezone || 'Asia/Kolkata');

      try {
        const created = await AttendanceModel.create({
          tenantId: qr.tenantId,
          branchId: branch._id,
          customerId: customer._id,
          membershipId,
          deviceId: device._id,
          qrId: qr._id,
          attendanceDate,
          checkedInAt: now,
          status: AttendanceStatus.OPEN,
          checkInMethod: AttendanceMethod.QR,
          locationVerification: {
            verified: geoResult.isWithinGeofence,
            distanceMeters: geoResult.distanceMeters,
            accuracyMeters: geoResult.accuracyMeters,
            status: geoResult.status,
            reason: geoResult.reason
          },
          ...(hasCoords
            ? {
                checkInLocation: {
                  latitude: input.latitude!,
                  longitude: input.longitude!,
                  accuracy: input.accuracy
                }
              }
            : {}),
          idempotencyKey: input.idempotencyKey?.trim() || undefined
        });

        await CustomerDeviceModel.updateOne({ _id: device._id }, { $set: { lastUsedAt: now } });

        await AuditService.log({
          actorId: customer._id,
          actorType: 'SYSTEM',
          tenantId: qr.tenantId,
          action: 'ATTENDANCE_DEVICE_CHECK_IN',
          resourceType: 'Attendance',
          resourceId: created._id.toString(),
          requestId: metadata?.requestId,
          metadata: {
            customerId: customer._id.toString(),
            deviceId: device._id.toString(),
            branchId: branch._id.toString()
          }
        });

        void NotificationService.trigger({
          tenantId: qr.tenantId,
          branchId: branch._id,
          category: NotificationCategory.ATTENDANCE,
          eventType: 'ATTENDANCE_CHECK_IN',
          priority: NotificationPriority.LOW,
          title: `QR Check-In: ${customer.fullName}`,
          message: `${customer.fullName} checked in via reception QR at ${branch.name}.`,
          actionUrl: '/attendance',
          entityType: 'Attendance',
          entityId: created._id.toString(),
          idempotencyKey: `dev_in_${created._id.toString()}`,
          target: {
            type: 'TENANT_STAFF',
            roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
          }
        });

        return {
          action: 'CHECK_IN' as const,
          attendance: created,
          customer: { fullName: customer.fullName, customerCode: customer.customerCode },
          branch: { name: branch.name },
          recordedAt: created.checkedInAt
        };
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          throw new ConflictError(
            'Concurrent attendance scan detected. Please try again.',
            ErrorCodes.ATTENDANCE_ALREADY_CHECKED_IN
          );
        }
        throw err;
      }
    }

    // Active OPEN session exists -> CHECK_OUT
    if (!openSession.branchId.equals(branch._id)) {
      throw new ValidationError(
        'Your active check-in session is at a different branch. Please scan that branch QR or ask staff to close the session.'
      );
    }

    const checkedOutAt = new Date();
    const durationSeconds = Math.max(
      0,
      Math.round((checkedOutAt.getTime() - openSession.checkedInAt.getTime()) / 1000)
    );

    const closed = await AttendanceModel.findOneAndUpdate(
      { _id: openSession._id, status: AttendanceStatus.OPEN },
      {
        $set: {
          status: AttendanceStatus.COMPLETED,
          checkedOutAt,
          durationSeconds,
          checkOutMethod: AttendanceMethod.QR,
          ...(hasCoords
            ? {
                checkOutLocation: {
                  latitude: input.latitude!,
                  longitude: input.longitude!,
                  accuracy: input.accuracy
                }
              }
            : {}),
          checkOutIdempotencyKey: input.idempotencyKey?.trim() || undefined
        }
      },
      { returnDocument: 'after' }
    );

    if (!closed) {
      throw new ConflictError(
        'Attendance session was already checked out concurrently.',
        ErrorCodes.ATTENDANCE_ALREADY_CHECKED_OUT
      );
    }

    await CustomerDeviceModel.updateOne({ _id: device._id }, { $set: { lastUsedAt: checkedOutAt } });

    await AuditService.log({
      actorId: customer._id,
      actorType: 'SYSTEM',
      tenantId: qr.tenantId,
      action: 'ATTENDANCE_DEVICE_CHECK_OUT',
      resourceType: 'Attendance',
      resourceId: closed._id.toString(),
      requestId: metadata?.requestId,
      metadata: {
        customerId: customer._id.toString(),
        deviceId: device._id.toString(),
        branchId: branch._id.toString(),
        durationSeconds
      }
    });

    void NotificationService.trigger({
      tenantId: qr.tenantId,
      branchId: branch._id,
      category: NotificationCategory.ATTENDANCE,
      eventType: 'ATTENDANCE_CHECK_OUT',
      priority: NotificationPriority.LOW,
      title: `QR Check-Out: ${customer.fullName}`,
      message: `${customer.fullName} checked out via reception QR at ${branch.name}.`,
      actionUrl: '/attendance',
      entityType: 'Attendance',
      entityId: closed._id.toString(),
      idempotencyKey: `dev_out_${closed._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
      }
    });

    return {
      action: 'CHECK_OUT' as const,
      attendance: closed,
      customer: { fullName: customer.fullName, customerCode: customer.customerCode },
      branch: { name: branch.name },
      recordedAt: closed.checkedOutAt
    };
  }

  // ── Staff Device Management ─────────────────────────────────────────────────

  public static async listDevices(
    tenantId: string | Types.ObjectId,
    query: { customerId?: string; status?: string; page?: number; limit?: number }
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (query.customerId && Types.ObjectId.isValid(query.customerId)) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.status && ['ACTIVE', 'BLOCKED', 'REVOKED'].includes(query.status)) {
      filter.status = query.status;
    }

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const [devices, total] = await Promise.all([
      CustomerDeviceModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('customerId', 'fullName customerCode phone email'),
      CustomerDeviceModel.countDocuments(filter)
    ]);

    return {
      devices: devices.map((d) => d.toJSON()),
      pagination: {
        page,
        pageSize: limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  public static async updateDeviceStatus(
    tenantId: string | Types.ObjectId,
    deviceId: string,
    userId: Types.ObjectId,
    newStatus: 'BLOCKED' | 'REVOKED',
    reason: string
  ): Promise<ICustomerDevice> {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(deviceId)) {
      throw new ValidationError('Invalid device ID format.');
    }

    const device = await CustomerDeviceModel.findOne({ _id: new Types.ObjectId(deviceId), tenantId: tId });
    if (!device) {
      throw new NotFoundError('Registered device not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    device.status = newStatus;
    device.revokedAt = new Date();
    device.revokedBy = userId;
    device.revokeReason = reason.trim();
    await device.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: newStatus === 'BLOCKED' ? 'CUSTOMER_DEVICE_BLOCKED' : 'CUSTOMER_DEVICE_REVOKED',
      resourceType: 'CustomerDevice',
      resourceId: device._id.toString(),
      metadata: {
        customerId: device.customerId.toString(),
        reason: device.revokeReason
      }
    });

    return device;
  }

  public static async rotateDevice(
    tenantId: string | Types.ObjectId,
    deviceId: string,
    userId: Types.ObjectId,
    reason: string
  ) {
    const device = await this.updateDeviceStatus(tenantId, deviceId, userId, 'REVOKED', `Rotated: ${reason}`);
    const issued = await this.issueEnrollmentCode(tenantId, device.customerId.toString(), userId, true);

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: new Types.ObjectId(tenantId.toString()),
      action: 'CUSTOMER_DEVICE_CREDENTIAL_ROTATED',
      resourceType: 'CustomerDevice',
      resourceId: device._id.toString(),
      metadata: { customerId: device.customerId.toString(), reason }
    });

    return {
      revokedDevice: device.toJSON(),
      ...issued
    };
  }
}
