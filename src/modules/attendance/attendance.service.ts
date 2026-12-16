import { Types } from 'mongoose';
import { AttendanceModel, IAttendance } from './attendance.model';
import { AttendanceQrModel } from './attendanceQr.model';
import { CustomerModel, ICustomer } from '../customers/customer.model';
import { BranchModel } from '../branches/branch.model';
import { TenantModel } from '../tenants/tenant.model';
import { CustomerMembershipModel } from '../customer-memberships/customerMembership.model';
import { AttendanceQrService } from './attendanceQr.service';
import { GeolocationUtil } from '../../shared/utils/geolocation';
import {
  AttendanceStatus,
  AttendanceMethod,
  LocationVerificationStatus,
  TenantAttendancePolicy
} from '../../shared/enums/attendance.enum';
import { CustomerMembershipStatus } from '../../shared/enums/customerMembership.enum';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';
import {
  NotFoundError,
  ValidationError,
  ConflictError,
  ForbiddenError,
  AppError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { IUser } from '../users/user.model';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';
import {
  CheckInInput,
  CheckOutInput,
  ManualAttendanceInput,
  ManualCloseInput,
  CorrectAttendanceInput,
  VoidAttendanceInput,
  AttendanceQueryInput,
  ReportsQueryInput
} from './attendance.validation';

export class AttendanceService {
  /**
   * Helper to format a Date into YYYY-MM-DD in a given timezone.
   */
  private static formatAttendanceDate(date: Date, timezone: string = 'Asia/Kolkata'): string {
    try {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      return formatter.format(date);
    } catch {
      return date.toISOString().split('T')[0];
    }
  }

  /**
   * Resolves the customer associated with the authenticated user or validates explicit customer ID.
   * Enforces customer identity isolation ("Customer cannot check in for another customer").
   */
  public static async resolveCustomerForUser(
    tenantId: Types.ObjectId,
    user: IUser,
    explicitCustomerId?: string
  ): Promise<ICustomer> {
    if (explicitCustomerId && Types.ObjectId.isValid(explicitCustomerId)) {
      const customer = await CustomerModel.findOne({
        _id: new Types.ObjectId(explicitCustomerId),
        tenantId
      });

      if (!customer) {
        throw new NotFoundError('Customer record not found in this organization.', ErrorCodes.CUSTOMER_NOT_FOUND);
      }

      // Check if authenticated user is the customer or authorized staff
      const isStaff = (user as any).role && ['OWNER', 'ADMIN', 'MANAGER', 'RECEPTIONIST'].includes((user as any).role);
      const isSuperAdmin = user.platformRole === 'SUPER_ADMIN';

      if (!isStaff && !isSuperAdmin) {
        // Must be the owner of the customer record
        const userEmailLower = user.email ? user.email.toLowerCase().trim() : '';
        const isEmailMatch = customer.normalizedEmail && customer.normalizedEmail === userEmailLower;
        const isUserIdMatch = customer.userId && customer.userId.equals(user._id);

        if (!isEmailMatch && !isUserIdMatch) {
          throw new ForbiddenError(
            'Customer cannot check in or check out for another customer.',
            ErrorCodes.ATTENDANCE_CROSS_CUSTOMER_FORBIDDEN
          );
        }

        // Link userId if not set
        if (!customer.userId) {
          customer.userId = user._id;
          await customer.save();
        }
      }

      return customer;
    }

    // Auto-resolve customer by authenticated user ID or email
    const userEmailLower = user.email ? user.email.toLowerCase().trim() : '';
    const customer = await CustomerModel.findOne({
      tenantId,
      $or: [
        { userId: user._id },
        { normalizedEmail: userEmailLower }
      ]
    });

    if (!customer) {
      throw new NotFoundError(
        'No customer profile found for the authenticated user in this organization.',
        ErrorCodes.CUSTOMER_NOT_FOUND
      );
    }

    if (!customer.userId) {
      customer.userId = user._id;
      await customer.save();
    }

    return customer;
  }

  /**
   * Evaluates membership eligibility based on tenant policy and membership statuses.
   */
  public static async evaluateMembershipEligibility(
    tenantId: Types.ObjectId,
    customerId: Types.ObjectId,
    branchId: Types.ObjectId,
    attendancePolicy: TenantAttendancePolicy
  ): Promise<Types.ObjectId | undefined> {
    if (attendancePolicy === TenantAttendancePolicy.ALLOW_ALL) {
      // Find active membership if exists, but do not block if none
      const activeMem = await CustomerMembershipModel.findOne({
        tenantId,
        customerId,
        status: CustomerMembershipStatus.ACTIVE
      });
      return activeMem?._id;
    }

    // Default: REQUIRE_ACTIVE_MEMBERSHIP
    const memberships = await CustomerMembershipModel.find({
      tenantId,
      customerId
    }).sort({ createdAt: -1 });

    if (memberships.length === 0) {
      throw new AppError(
        403,
        'An active membership is required for attendance.',
        ErrorCodes.ATTENDANCE_MEMBERSHIP_REQUIRED
      );
    }

    // Check for active membership covering this branch
    const activeMem = memberships.find((m) => {
      if (m.status !== CustomerMembershipStatus.ACTIVE) return false;
      return !m.branchId || m.branchId.equals(branchId);
    });

    if (activeMem) {
      return activeMem._id;
    }

    // If no active membership, diagnose specific non-active status for actionable feedback
    const scheduledMem = memberships.find((m) => m.status === CustomerMembershipStatus.SCHEDULED);
    if (scheduledMem) {
      throw new AppError(
        403,
        `Your membership (${scheduledMem.planSnapshot.name}) is scheduled and has not started yet.`,
        ErrorCodes.ATTENDANCE_MEMBERSHIP_SCHEDULED
      );
    }

    const onHoldMem = memberships.find((m) => m.status === CustomerMembershipStatus.ON_HOLD);
    if (onHoldMem) {
      throw new AppError(
        403,
        'Your membership is currently on hold. Please contact staff to reactivate.',
        ErrorCodes.ATTENDANCE_MEMBERSHIP_ON_HOLD
      );
    }

    const expiredMem = memberships.find((m) => m.status === CustomerMembershipStatus.EXPIRED);
    if (expiredMem) {
      throw new AppError(
        403,
        'Your membership has expired. Please renew your membership to check in.',
        ErrorCodes.ATTENDANCE_MEMBERSHIP_EXPIRED
      );
    }

    const cancelledMem = memberships.find((m) => m.status === CustomerMembershipStatus.CANCELLED);
    if (cancelledMem) {
      throw new AppError(
        403,
        'Your membership has been cancelled.',
        ErrorCodes.ATTENDANCE_MEMBERSHIP_CANCELLED
      );
    }

    throw new AppError(
      403,
      'Active membership required for attendance at this branch.',
      ErrorCodes.ATTENDANCE_MEMBERSHIP_REQUIRED
    );
  }

  /**
   * Customer Check-in via QR Code and Geolocation
   */
  public static async checkIn(
    tenantId: string | Types.ObjectId,
    user: IUser,
    input: CheckInInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    // 1. Resolve Customer
    const customer = await this.resolveCustomerForUser(tId, user, input.customerId);

    if (customer.status !== CustomerStatus.ACTIVE) {
      throw new ValidationError(
        `Cannot check in customer with status '${customer.status}'. Customer must be ACTIVE.`,
        { code: ErrorCodes.ATTENDANCE_CUSTOMER_INACTIVE }
      );
    }

    // 2. Check Idempotency Replay
    if (input.idempotencyKey && input.idempotencyKey.trim()) {
      const existingKeyRecord = await AttendanceModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey.trim()
      })
        .populate('branchId', 'name isDefault address geofence')
        .populate('customerId', 'fullName customerCode phone email');

      if (existingKeyRecord) {
        const recordCustId = (existingKeyRecord.customerId as any)?._id || existingKeyRecord.customerId;
        if (!recordCustId.equals(customer._id)) {
          throw new ConflictError(
            'Idempotency key was previously used with a different customer or payload.',
            ErrorCodes.IDEMPOTENCY_CONFLICT
          );
        }
        return existingKeyRecord;
      }
    }

    // 3. Validate QR Token
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);

    if (!qr.tenantId.equals(tId)) {
      throw new AppError(
        403,
        'The scanned QR code belongs to a different organization.',
        ErrorCodes.CROSS_TENANT_ACCESS_DENIED
      );
    }

    const branch = await BranchModel.findOne({ _id: qr.branchId, tenantId: tId });
    if (!branch || branch.status !== 'ACTIVE') {
      throw new NotFoundError('Branch not found or inactive.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    // 4. Check for Open Attendance Session (Duplicate check-in prevention)
    const existingOpenSession = await AttendanceModel.findOne({
      tenantId: tId,
      customerId: customer._id,
      status: AttendanceStatus.OPEN
    });

    if (existingOpenSession) {
      if (input.idempotencyKey && existingOpenSession.idempotencyKey === input.idempotencyKey.trim()) {
        const populated = await AttendanceModel.findById(existingOpenSession._id)
          .populate('branchId', 'name isDefault address geofence')
          .populate('customerId', 'fullName customerCode phone email');
        return populated || existingOpenSession;
      }

      throw new ConflictError(
        `Customer already has an active check-in session at branch (checked in at ${existingOpenSession.checkedInAt.toISOString()}). Please check out first.`,
        ErrorCodes.ATTENDANCE_ALREADY_CHECKED_IN
      );
    }

    // 5. Verify Membership Eligibility
    const tenant = await TenantModel.findById(tId);
    const attendancePolicy = tenant?.attendancePolicy || TenantAttendancePolicy.REQUIRE_ACTIVE_MEMBERSHIP;
    const membershipId = await this.evaluateMembershipEligibility(
      tId,
      customer._id,
      branch._id,
      attendancePolicy
    );

    // 6. Geolocation Verification
    const hasCoords = typeof input.latitude === 'number' && typeof input.longitude === 'number';
    const geoResult = GeolocationUtil.validateGeofence(
      branch.geofence || {},
      {
        latitude: input.latitude,
        longitude: input.longitude,
        accuracy: input.accuracy
      },
      true // Throw error on out-of-geofence under strict policy
    );

    // 7. Atomic Creation of Attendance Record
    const now = new Date();
    const attendanceDate = this.formatAttendanceDate(now, tenant?.address?.timezone || 'Asia/Kolkata');

    try {
      const attendance = await AttendanceModel.create({
        tenantId: tId,
        branchId: branch._id,
        customerId: customer._id,
        membershipId,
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
        idempotencyKey: input.idempotencyKey ? input.idempotencyKey.trim() : undefined,
        createdBy: user._id,
        updatedBy: user._id
      });

      await AuditService.log({
        actorId: user._id,
        actorType: 'USER',
        tenantId: tId,
        action: 'ATTENDANCE_CHECK_IN',
        resourceType: 'Attendance',
        resourceId: attendance._id.toString(),
        requestId: metadata?.requestId,
        metadata: {
          customerId: customer._id.toString(),
          customerCode: customer.customerCode,
          branchId: branch._id.toString(),
          distanceMeters: geoResult.distanceMeters,
          verificationStatus: geoResult.status
        }
      });

      const populated = await AttendanceModel.findById(attendance._id)
        .populate('branchId', 'name isDefault address geofence')
        .populate('customerId', 'fullName customerCode phone email');

      void NotificationService.trigger({
        tenantId: tId,
        branchId: branch._id,
        category: NotificationCategory.ATTENDANCE,
        eventType: 'ATTENDANCE_CHECK_IN',
        priority: NotificationPriority.LOW,
        title: `Check-In: ${customer.fullName}`,
        message: `${customer.fullName} checked in at ${branch.name}.`,
        actionUrl: '/attendance',
        entityType: 'Attendance',
        entityId: attendance._id.toString(),
        idempotencyKey: `att_in_${attendance._id.toString()}`,
        target: {
          type: 'TENANT_STAFF',
          roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
        }
      });

      return populated!;
    } catch (err: any) {
      if (err.code === 11000) {
        // MongoDB duplicate key error on open session partial index or idempotency
        if (input.idempotencyKey) {
          const existing = await AttendanceModel.findOne({
            tenantId: tId,
            idempotencyKey: input.idempotencyKey.trim()
          })
            .populate('branchId', 'name isDefault address geofence')
            .populate('customerId', 'fullName customerCode phone email');

          if (existing) {
            const existingCustId = (existing.customerId as any)?._id || existing.customerId;
            if (!existingCustId.equals(customer._id)) {
              throw new ConflictError(
                'Idempotency key was previously used with a different customer or payload.',
                ErrorCodes.IDEMPOTENCY_CONFLICT
              );
            }
            return existing;
          }
        }

        throw new ConflictError(
          'Customer already has an active check-in session.',
          ErrorCodes.ATTENDANCE_ALREADY_CHECKED_IN
        );
      }
      throw err;
    }
  }

  /**
   * Customer Check-out via QR Code and Geolocation
   */
  public static async checkOut(
    tenantId: string | Types.ObjectId,
    user: IUser,
    input: CheckOutInput,
    metadata?: { ipAddress?: string; userAgent?: string; requestId?: string }
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    // 1. Resolve Customer
    const customer = await this.resolveCustomerForUser(tId, user, input.customerId);

    // 2. Check Idempotency Replay on Check-out
    if (input.idempotencyKey && input.idempotencyKey.trim()) {
      const existingClosed = await AttendanceModel.findOne({
        tenantId: tId,
        checkOutIdempotencyKey: input.idempotencyKey.trim()
      })
        .populate('branchId', 'name isDefault address geofence')
        .populate('customerId', 'fullName customerCode phone email');

      if (existingClosed) {
        const recordCustId = (existingClosed.customerId as any)?._id || existingClosed.customerId;
        if (!recordCustId.equals(customer._id)) {
          throw new ConflictError(
            'Idempotency key was previously used with a different customer or payload.',
            ErrorCodes.IDEMPOTENCY_CONFLICT
          );
        }
        return existingClosed;
      }
    }

    // 3. Validate QR Token
    const qr = await AttendanceQrService.verifyQrToken(input.qrToken);

    if (!qr.tenantId.equals(tId)) {
      throw new AppError(
        403,
        'The scanned QR code belongs to a different organization.',
        ErrorCodes.CROSS_TENANT_ACCESS_DENIED
      );
    }

    const branch = await BranchModel.findOne({ _id: qr.branchId, tenantId: tId });
    if (!branch) {
      throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    // 3. Validate Geolocation for Check-out
    const hasCoords = typeof input.latitude === 'number' && typeof input.longitude === 'number';
    GeolocationUtil.validateGeofence(
      branch.geofence || {},
      {
        latitude: input.latitude,
        longitude: input.longitude,
        accuracy: input.accuracy
      },
      true
    );

    // 4. Find Customer's Open Session
    const openSession = await AttendanceModel.findOne({
      tenantId: tId,
      customerId: customer._id,
      status: AttendanceStatus.OPEN
    });

    if (!openSession) {
      throw new NotFoundError(
        'No open attendance session found to check out.',
        ErrorCodes.ATTENDANCE_NO_OPEN_SESSION
      );
    }

    // Verify session belongs to the same branch
    if (!openSession.branchId.equals(branch._id)) {
      throw new ValidationError(
        'Your active check-in session is at a different branch. Please scan that branch QR or ask staff to close the session.'
      );
    }

    // Verify session belongs to the customer
    if (!openSession.customerId.equals(customer._id)) {
      throw new ForbiddenError(
        'Customer cannot check out another customer session.',
        ErrorCodes.ATTENDANCE_CROSS_CUSTOMER_FORBIDDEN
      );
    }

    // 5. Calculate Server-Side Duration
    const checkedOutAt = new Date();
    const durationSeconds = Math.max(
      0,
      Math.round((checkedOutAt.getTime() - openSession.checkedInAt.getTime()) / 1000)
    );

    // 6. Atomically Close Attendance Session
    const updated = await AttendanceModel.findOneAndUpdate(
      {
        _id: openSession._id,
        status: AttendanceStatus.OPEN
      },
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
          checkOutIdempotencyKey: input.idempotencyKey ? input.idempotencyKey.trim() : undefined,
          updatedBy: user._id
        }
      },
      { returnDocument: 'after' }
    )
      .populate('branchId', 'name isDefault address geofence')
      .populate('customerId', 'fullName customerCode phone email');

    if (!updated) {
      if (input.idempotencyKey && input.idempotencyKey.trim()) {
        const existingClosed = await AttendanceModel.findOne({
          tenantId: tId,
          checkOutIdempotencyKey: input.idempotencyKey.trim()
        })
          .populate('branchId', 'name isDefault address geofence')
          .populate('customerId', 'fullName customerCode phone email');

        if (existingClosed) {
          const recordCustId = (existingClosed.customerId as any)?._id || existingClosed.customerId;
          if (!recordCustId.equals(customer._id)) {
            throw new ConflictError(
              'Idempotency key was previously used with a different customer or payload.',
              ErrorCodes.IDEMPOTENCY_CONFLICT
            );
          }
          return existingClosed;
        }
      }

      throw new ConflictError(
        'Attendance session was already checked out or closed concurrently.',
        ErrorCodes.ATTENDANCE_ALREADY_CHECKED_OUT
      );
    }

    await AuditService.log({
      actorId: user._id,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_CHECK_OUT',
      resourceType: 'Attendance',
      resourceId: updated._id.toString(),
      requestId: metadata?.requestId,
      metadata: {
        customerId: customer._id.toString(),
        customerCode: customer.customerCode,
        branchId: branch._id.toString(),
        durationSeconds
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: branch._id,
      category: NotificationCategory.ATTENDANCE,
      eventType: 'ATTENDANCE_CHECK_OUT',
      priority: NotificationPriority.LOW,
      title: `Check-Out: ${customer.fullName}`,
      message: `${customer.fullName} checked out at ${branch.name}.`,
      actionUrl: '/attendance',
      entityType: 'Attendance',
      entityId: updated._id.toString(),
      idempotencyKey: `att_out_${updated._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.RECEPTIONIST]
      }
    });

    return updated;
  }

  /**
   * Get authenticated customer's current open session (if any)
   */
  public static async getMyCurrentSession(
    tenantId: string | Types.ObjectId,
    user: IUser
  ): Promise<any | null> {
    const tId = new Types.ObjectId(tenantId.toString());
    const customer = await this.resolveCustomerForUser(tId, user);

    const session = await AttendanceModel.findOne({
      tenantId: tId,
      customerId: customer._id,
      status: AttendanceStatus.OPEN
    })
      .populate('branchId', 'name isDefault address geofence')
      .populate('customerId', 'fullName customerCode phone email');

    if (!session) return null;

    const currentDurationSeconds = Math.max(
      0,
      Math.round((Date.now() - session.checkedInAt.getTime()) / 1000)
    );

    const sessionObj = session.toJSON();
    return {
      ...sessionObj,
      currentDurationSeconds
    };
  }

  /**
   * Get authenticated customer's attendance history
   */
  public static async getMyHistory(
    tenantId: string | Types.ObjectId,
    user: IUser,
    query: { page?: number; limit?: number }
  ): Promise<any> {
    const tId = new Types.ObjectId(tenantId.toString());
    const customer = await this.resolveCustomerForUser(tId, user);

    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const filter = { tenantId: tId, customerId: customer._id };

    const [records, total] = await Promise.all([
      AttendanceModel.find(filter)
        .sort({ checkedInAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('branchId', 'name isDefault'),
      AttendanceModel.countDocuments(filter)
    ]);

    return {
      attendance: records,
      pagination: {
        page,
        pageSize: limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  /**
   * Live attendance: Customers currently inside the facility (status: OPEN)
   */
  public static async getCurrentAttendance(
    tenantId: string | Types.ObjectId,
    branchId?: string
  ): Promise<{
    currentlyInsideCount: number;
    branchBreakdown: Array<{ branchId: string; branchName: string; count: number }>;
    customers: any[];
  }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = {
      tenantId: tId,
      status: AttendanceStatus.OPEN
    };

    if (branchId && Types.ObjectId.isValid(branchId)) {
      filter.branchId = new Types.ObjectId(branchId);
    }

    const openSessions = await AttendanceModel.find(filter)
      .sort({ checkedInAt: -1 })
      .populate('customerId', 'fullName customerCode phone email gender')
      .populate('branchId', 'name isDefault')
      .populate('membershipId', 'planSnapshot category status');

    const now = Date.now();
    const branchCountMap = new Map<string, { branchName: string; count: number }>();

    const customerList = openSessions.map((session) => {
      const bId = session.branchId?._id ? session.branchId._id.toString() : session.branchId.toString();
      const bName = (session.branchId as any)?.name || 'Default Branch';

      if (!branchCountMap.has(bId)) {
        branchCountMap.set(bId, { branchName: bName, count: 0 });
      }
      branchCountMap.get(bId)!.count++;

      const currentDurationSeconds = Math.max(
        0,
        Math.round((now - session.checkedInAt.getTime()) / 1000)
      );

      const sessionObj = session.toJSON();
      return {
        ...sessionObj,
        currentDurationSeconds
      };
    });

    const branchBreakdown = Array.from(branchCountMap.entries()).map(([bId, val]) => ({
      branchId: bId,
      branchName: val.branchName,
      count: val.count
    }));

    return {
      currentlyInsideCount: openSessions.length,
      branchBreakdown,
      customers: customerList
    };
  }

  /**
   * Filterable and paginated attendance list for staff
   */
  public static async listAttendance(
    tenantId: string | Types.ObjectId,
    query: AttendanceQueryInput
  ): Promise<any> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (query.customerId && Types.ObjectId.isValid(query.customerId)) {
      filter.customerId = new Types.ObjectId(query.customerId);
    } else if (query.search && query.search.trim()) {
      const escaped = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      const matchingCustomers = await CustomerModel.find({
        tenantId: tId,
        $or: [
          { fullName: regex },
          { phone: regex },
          { customerCode: regex },
          { email: regex }
        ]
      }).select('_id');
      filter.customerId = { $in: matchingCustomers.map((c) => c._id) };
    }

    if (query.branchId && Types.ObjectId.isValid(query.branchId)) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }

    if (query.status) {
      filter.status = query.status;
    }

    if (query.checkInMethod) {
      filter.checkInMethod = query.checkInMethod;
    }

    if (query.startDate || query.endDate) {
      filter.attendanceDate = {};
      if (query.startDate) (filter.attendanceDate as any).$gte = query.startDate;
      if (query.endDate) (filter.attendanceDate as any).$lte = query.endDate;
    }

    const skip = (query.page - 1) * query.limit;

    const [records, total] = await Promise.all([
      AttendanceModel.find(filter)
        .sort({ checkedInAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'fullName customerCode phone email')
        .populate('branchId', 'name isDefault address')
        .populate('membershipId', 'planSnapshot category'),
      AttendanceModel.countDocuments(filter)
    ]);

    return {
      attendance: records,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  /**
   * Get single attendance record by ID
   */
  public static async getAttendanceById(
    tenantId: string | Types.ObjectId,
    attendanceId: string
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(attendanceId)) {
      throw new ValidationError('Invalid attendance ID format.');
    }

    const attendance = await AttendanceModel.findOne({
      _id: new Types.ObjectId(attendanceId),
      tenantId: tId
    })
      .populate('customerId', 'fullName customerCode phone email address')
      .populate('branchId', 'name isDefault address geofence')
      .populate('membershipId', 'planSnapshot category status')
      .populate('createdBy', 'name email')
      .populate('updatedBy', 'name email')
      .populate('manualCorrection.correctedBy', 'name email')
      .populate('manualOverride.overriddenBy', 'name email')
      .populate('voidDetails.voidedBy', 'name email');

    if (!attendance) {
      throw new NotFoundError('Attendance record not found.', ErrorCodes.ATTENDANCE_NOT_FOUND);
    }

    return attendance;
  }

  /**
   * Attendance Aggregation Reports Summary
   */
  public static async getReportsSummary(
    tenantId: string | Types.ObjectId,
    query: ReportsQueryInput
  ): Promise<any> {
    const tId = new Types.ObjectId(tenantId.toString());
    const match: Record<string, unknown> = {
      tenantId: tId,
      status: { $ne: AttendanceStatus.VOIDED }
    };

    if (query.branchId && Types.ObjectId.isValid(query.branchId)) {
      match.branchId = new Types.ObjectId(query.branchId);
    }

    if (query.startDate || query.endDate) {
      match.attendanceDate = {};
      if (query.startDate) (match.attendanceDate as any).$gte = query.startDate;
      if (query.endDate) (match.attendanceDate as any).$lte = query.endDate;
    }

    const [summaryResult, dailyBreakdown, branchBreakdown, openCount, repeatResult, incompleteCount] = await Promise.all([
      // Overall Metrics
      AttendanceModel.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            totalCheckIns: { $sum: 1 },
            uniqueCustomersSet: { $addToSet: '$customerId' },
            completedSessions: {
              $sum: { $cond: [{ $eq: ['$status', AttendanceStatus.COMPLETED] }, 1, 0] }
            },
            totalDurationSeconds: {
              $sum: { $ifNull: ['$durationSeconds', 0] }
            }
          }
        }
      ]),

      // Daily Breakdown
      AttendanceModel.aggregate([
        { $match: match },
        {
          $group: {
            _id: '$attendanceDate',
            count: { $sum: 1 },
            uniqueCustomersSet: { $addToSet: '$customerId' },
            avgDuration: { $avg: '$durationSeconds' }
          }
        },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            date: '$_id',
            checkIns: '$count',
            uniqueCustomers: { $size: '$uniqueCustomersSet' },
            avgDurationMinutes: {
              $round: [{ $divide: [{ $ifNull: ['$avgDuration', 0] }, 60] }, 1]
            }
          }
        }
      ]),

      // Branch Breakdown
      AttendanceModel.aggregate([
        { $match: match },
        {
          $group: {
            _id: '$branchId',
            count: { $sum: 1 },
            uniqueCustomersSet: { $addToSet: '$customerId' }
          }
        },
        {
          $lookup: {
            from: 'branches',
            localField: '_id',
            foreignField: '_id',
            as: 'branch'
          }
        },
        { $unwind: { path: '$branch', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            branchId: '$_id',
            branchName: { $ifNull: ['$branch.name', 'Unknown Branch'] },
            checkIns: '$count',
            uniqueCustomers: { $size: '$uniqueCustomersSet' }
          }
        }
      ]),

      // Open Sessions Currently Inside
      AttendanceModel.countDocuments({
        tenantId: tId,
        status: AttendanceStatus.OPEN,
        ...(query.branchId && Types.ObjectId.isValid(query.branchId) ? { branchId: new Types.ObjectId(query.branchId) } : {})
      }),

      // Repeat Visitors (customers with >= 2 visits in range)
      AttendanceModel.aggregate([
        { $match: match },
        { $group: { _id: '$customerId', visits: { $sum: 1 } } },
        { $match: { visits: { $gte: 2 } } },
        { $count: 'repeatVisitors' }
      ]),

      // Incomplete Sessions (OPEN sessions from before today in UTC/IST)
      AttendanceModel.countDocuments({
        tenantId: tId,
        status: AttendanceStatus.OPEN,
        attendanceDate: { $lt: this.formatAttendanceDate(new Date()) },
        ...(query.branchId && Types.ObjectId.isValid(query.branchId) ? { branchId: new Types.ObjectId(query.branchId) } : {})
      })
    ]);

    const stats = summaryResult[0] || {
      totalCheckIns: 0,
      uniqueCustomersSet: [],
      completedSessions: 0,
      totalDurationSeconds: 0
    };

    const totalCheckIns = stats.totalCheckIns || 0;
    const uniqueCustomers = stats.uniqueCustomersSet?.length || 0;
    const completedSessions = stats.completedSessions || 0;
    const averageDurationSeconds =
      completedSessions > 0 ? Math.round(stats.totalDurationSeconds / completedSessions) : 0;

    return {
      totalCheckIns,
      uniqueCustomers,
      repeatVisitors: repeatResult[0]?.repeatVisitors || 0,
      currentlyInside: openCount,
      incompleteSessions: incompleteCount,
      averageDurationMinutes: Math.round(averageDurationSeconds / 60),
      averageDurationSeconds,
      dailyBreakdown,
      branchBreakdown
    };
  }

  /**
   * Manual Attendance Entry by Authorized Staff
   */
  public static async createManualAttendance(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: ManualAttendanceInput
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(input.customerId) || !Types.ObjectId.isValid(input.branchId)) {
      throw new ValidationError('Invalid customer ID or branch ID format.');
    }

    const [customer, branch] = await Promise.all([
      CustomerModel.findOne({ _id: new Types.ObjectId(input.customerId), tenantId: tId }),
      BranchModel.findOne({ _id: new Types.ObjectId(input.branchId), tenantId: tId })
    ]);

    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }
    if (!branch) {
      throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    const checkInDate = new Date(input.checkedInAt);
    let checkOutDate: Date | undefined;
    let durationSeconds: number | undefined;
    let status = AttendanceStatus.OPEN;

    if (input.checkedOutAt) {
      checkOutDate = new Date(input.checkedOutAt);
      if (checkOutDate.getTime() < checkInDate.getTime()) {
        throw new ValidationError('Check-out timestamp cannot be earlier than check-in timestamp.');
      }
      durationSeconds = Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 1000);
      status = AttendanceStatus.COMPLETED;
    }

    // Check if open session already exists if this is being created as OPEN
    if (status === AttendanceStatus.OPEN) {
      const existing = await AttendanceModel.findOne({
        tenantId: tId,
        customerId: customer._id,
        status: AttendanceStatus.OPEN
      });
      if (existing) {
        throw new ConflictError(
          'Customer already has an active open session. Close existing session first.',
          ErrorCodes.ATTENDANCE_ALREADY_CHECKED_IN
        );
      }
    }

    const tenant = await TenantModel.findById(tId);
    const attendanceDate = this.formatAttendanceDate(checkInDate, tenant?.address?.timezone || 'Asia/Kolkata');

    // Attach active membership if exists
    const activeMem = await CustomerMembershipModel.findOne({
      tenantId: tId,
      customerId: customer._id,
      status: CustomerMembershipStatus.ACTIVE
    });

    const attendance = await AttendanceModel.create({
      tenantId: tId,
      branchId: branch._id,
      customerId: customer._id,
      membershipId: activeMem?._id,
      attendanceDate,
      checkedInAt: checkInDate,
      checkedOutAt: checkOutDate,
      durationSeconds,
      status,
      checkInMethod: AttendanceMethod.MANUAL,
      checkOutMethod: checkOutDate ? AttendanceMethod.MANUAL : undefined,
      locationVerification: {
        verified: true,
        status: LocationVerificationStatus.MANUAL_OVERRIDE,
        reason: `Manual staff entry: ${input.reason}`
      },
      manualOverride: {
        overriddenAt: new Date(),
        overriddenBy: userId,
        reason: input.reason,
        overrideType: 'STAFF_MANUAL_ENTRY'
      },
      createdBy: userId,
      updatedBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_MANUAL_CREATE',
      resourceType: 'Attendance',
      resourceId: attendance._id.toString(),
      metadata: {
        customerId: customer._id.toString(),
        customerCode: customer.customerCode,
        branchId: branch._id.toString(),
        reason: input.reason
      }
    });

    return attendance;
  }

  /**
   * Manual Close of an open session by authorized staff
   */
  public static async manualCloseSession(
    tenantId: string | Types.ObjectId,
    attendanceId: string,
    userId: Types.ObjectId,
    input: ManualCloseInput
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(attendanceId)) {
      throw new ValidationError('Invalid attendance ID format.');
    }

    const attendance = await AttendanceModel.findOne({
      _id: new Types.ObjectId(attendanceId),
      tenantId: tId
    });

    if (!attendance) {
      throw new NotFoundError('Attendance record not found.', ErrorCodes.ATTENDANCE_NOT_FOUND);
    }

    if (attendance.status !== AttendanceStatus.OPEN) {
      throw new ValidationError(
        `Cannot close attendance with status '${attendance.status}'. Only OPEN sessions can be closed.`,
        { code: ErrorCodes.ATTENDANCE_ALREADY_CHECKED_OUT }
      );
    }

    const checkOutDate = input.checkedOutAt ? new Date(input.checkedOutAt) : new Date();
    if (checkOutDate.getTime() < attendance.checkedInAt.getTime()) {
      throw new ValidationError('Check-out timestamp cannot be earlier than check-in timestamp.');
    }

    const durationSeconds = Math.round((checkOutDate.getTime() - attendance.checkedInAt.getTime()) / 1000);

    attendance.status = AttendanceStatus.MANUALLY_CLOSED;
    attendance.checkedOutAt = checkOutDate;
    attendance.durationSeconds = durationSeconds;
    attendance.checkOutMethod = AttendanceMethod.MANUAL;
    attendance.manualOverride = {
      overriddenAt: new Date(),
      overriddenBy: userId,
      reason: input.reason,
      overrideType: 'STAFF_MANUAL_CLOSE'
    };
    attendance.updatedBy = userId;
    await attendance.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_MANUAL_CLOSE',
      resourceType: 'Attendance',
      resourceId: attendance._id.toString(),
      metadata: {
        customerId: attendance.customerId.toString(),
        reason: input.reason,
        durationSeconds
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: attendance.branchId,
      category: NotificationCategory.ATTENDANCE,
      eventType: 'ATTENDANCE_MANUALLY_CLOSED',
      priority: NotificationPriority.MEDIUM,
      title: `Attendance Session Manually Closed`,
      message: `An open attendance session was closed by staff (${input.reason}).`,
      actionUrl: '/attendance',
      entityType: 'Attendance',
      entityId: attendance._id.toString(),
      idempotencyKey: `att_close_${attendance._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return attendance;
  }

  /**
   * Correct attendance timestamps by authorized staff
   */
  public static async correctAttendance(
    tenantId: string | Types.ObjectId,
    attendanceId: string,
    userId: Types.ObjectId,
    input: CorrectAttendanceInput
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(attendanceId)) {
      throw new ValidationError('Invalid attendance ID format.');
    }

    const attendance = await AttendanceModel.findOne({
      _id: new Types.ObjectId(attendanceId),
      tenantId: tId
    });

    if (!attendance) {
      throw new NotFoundError('Attendance record not found.', ErrorCodes.ATTENDANCE_NOT_FOUND);
    }

    if (attendance.status === AttendanceStatus.VOIDED) {
      throw new ValidationError('Cannot correct a voided attendance record.', {
        code: ErrorCodes.ATTENDANCE_ALREADY_VOID
      });
    }

    const previousValues = {
      checkedInAt: attendance.checkedInAt,
      checkedOutAt: attendance.checkedOutAt,
      durationSeconds: attendance.durationSeconds,
      status: attendance.status
    };

    if (input.checkedInAt) {
      attendance.checkedInAt = new Date(input.checkedInAt);
      const tenant = await TenantModel.findById(tId);
      attendance.attendanceDate = this.formatAttendanceDate(
        attendance.checkedInAt,
        tenant?.address?.timezone || 'Asia/Kolkata'
      );
    }

    if (input.checkedOutAt) {
      attendance.checkedOutAt = new Date(input.checkedOutAt);
    }

    if (attendance.checkedOutAt && attendance.checkedOutAt.getTime() < attendance.checkedInAt.getTime()) {
      throw new ValidationError('Check-out timestamp cannot be earlier than check-in timestamp.');
    }

    if (attendance.checkedOutAt) {
      attendance.durationSeconds = Math.round(
        (attendance.checkedOutAt.getTime() - attendance.checkedInAt.getTime()) / 1000
      );
      if (attendance.status === AttendanceStatus.OPEN) {
        attendance.status = AttendanceStatus.COMPLETED;
      }
    }

    const correctionRecord = {
      correctedAt: new Date(),
      correctedBy: userId,
      previousValues,
      reason: input.reason
    };
    attendance.manualCorrection = correctionRecord;
    attendance.correctionHistory = [...(attendance.correctionHistory || []), correctionRecord];
    attendance.updatedBy = userId;
    await attendance.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_CORRECTED',
      resourceType: 'Attendance',
      resourceId: attendance._id.toString(),
      metadata: {
        previousValues,
        newValues: {
          checkedInAt: attendance.checkedInAt,
          checkedOutAt: attendance.checkedOutAt,
          durationSeconds: attendance.durationSeconds,
          status: attendance.status
        },
        reason: input.reason
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: attendance.branchId,
      category: NotificationCategory.ATTENDANCE,
      eventType: 'ATTENDANCE_CORRECTED',
      priority: NotificationPriority.MEDIUM,
      title: `Attendance Record Corrected`,
      message: `Attendance timestamps were updated by staff (${input.reason}).`,
      actionUrl: '/attendance',
      entityType: 'Attendance',
      entityId: attendance._id.toString(),
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return attendance;
  }

  /**
   * Void an invalid attendance record (audit-logged, never hard deleted)
   */
  public static async voidAttendance(
    tenantId: string | Types.ObjectId,
    attendanceId: string,
    userId: Types.ObjectId,
    input: VoidAttendanceInput
  ): Promise<IAttendance> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (!Types.ObjectId.isValid(attendanceId)) {
      throw new ValidationError('Invalid attendance ID format.');
    }

    const attendance = await AttendanceModel.findOne({
      _id: new Types.ObjectId(attendanceId),
      tenantId: tId
    });

    if (!attendance) {
      throw new NotFoundError('Attendance record not found.', ErrorCodes.ATTENDANCE_NOT_FOUND);
    }

    if (attendance.status === AttendanceStatus.VOIDED) {
      throw new ValidationError('Attendance record is already voided.', {
        code: ErrorCodes.ATTENDANCE_ALREADY_VOID
      });
    }

    attendance.status = AttendanceStatus.VOIDED;
    attendance.voidDetails = {
      voidedAt: new Date(),
      voidedBy: userId,
      reason: input.reason
    };
    attendance.updatedBy = userId;
    await attendance.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ATTENDANCE_VOIDED',
      resourceType: 'Attendance',
      resourceId: attendance._id.toString(),
      metadata: {
        customerId: attendance.customerId.toString(),
        reason: input.reason
      }
    });

    return attendance;
  }
}
