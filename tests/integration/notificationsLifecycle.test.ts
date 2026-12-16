import { describe, it, expect, beforeAll, vi } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantMembershipModel } from '../../src/modules/tenants/tenantMembership.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { CustomerMembershipModel } from '../../src/modules/customer-memberships/customerMembership.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { AttendanceModel } from '../../src/modules/attendance/attendance.model';
import { ReviewFeedbackModel } from '../../src/modules/reviews/reviewFeedback.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { NotificationModel } from '../../src/modules/notifications/notification.model';
import { NotificationDeliveryModel } from '../../src/modules/notifications/notificationDelivery.model';
import { NotificationService } from '../../src/modules/notifications/notification.service';
import {
  NotificationCategory,
  NotificationDeliveryStatus,
  NotificationPriority
} from '../../src/modules/notifications/notification.enums';
import { NotificationReminderJob } from '../../src/jobs/notificationReminder.job';
import { EmailService } from '../../src/integrations/email/email.service';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { PlatformRole, TenantRole } from '../../src/shared/enums/roles.enum';
import { CustomerMembershipStatus } from '../../src/shared/enums/customerMembership.enum';
import { PlanDurationUnit, BillingInterval } from '../../src/shared/enums/membershipPlan.enum';
import { InvoiceStatus, InvoiceLineItemType } from '../../src/shared/enums/invoice.enum';
import { AttendanceStatus, AttendanceMethod } from '../../src/shared/enums/attendance.enum';
import { FeedbackStatus, FeedbackSource } from '../../src/shared/enums/review.enum';
import { env } from '../../src/config/env';

const app = createApp();
const request = supertest(app);

const waitTick = () => new Promise((r) => setTimeout(r, 40));

describe('Integration Tests: Centralized Notifications, Preferences, Scheduler & Multi-Tenant Security', () => {
  let tenantA: any;
  let tenantB: any;
  let branchA2: any;
  let receptionistAToken: string;
  let customerAToken: string;
  let customerAId: string;
  let superAdminToken: string;

  beforeAll(async () => {
    await NotificationService.ensureIndexesReady();
    tenantA = await TestFactory.createTenantContext({ tenantName: 'Apex Barbell Club' });
    tenantB = await TestFactory.createTenantContext({ tenantName: 'Zen Yoga Retreat' });

    branchA2 = await BranchModel.create({
      tenantId: tenantA.tenant._id,
      name: 'West Branch',
      isDefault: false,
      status: 'ACTIVE'
    });

    // Create Receptionist user in Tenant A
    const recepUser = await UserModel.create({
      name: 'Receptionist A',
      email: 'recep_notif_a@business.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });
    await TenantMembershipModel.create({
      userId: recepUser._id,
      tenantId: tenantA.tenant._id,
      role: TenantRole.RECEPTIONIST,
      status: 'ACTIVE'
    });
    const recepSession = await SessionModel.create({
      userId: recepUser._id,
      tenantId: tenantA.tenant._id,
      refreshTokenHash: CryptoUtil.hashRefreshToken(CryptoUtil.generateRefreshToken()),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });
    receptionistAToken = JwtUtil.signAccessToken({
      userId: recepUser._id.toString(),
      sessionId: recepSession._id.toString(),
      tenantId: tenantA.tenant._id.toString(),
      role: TenantRole.RECEPTIONIST
    });

    // Create linked Customer + Customer user in Tenant A
    const custUser = await UserModel.create({
      name: 'Member Portal User',
      email: 'member_portal@test.com',
      status: 'ACTIVE',
      isEmailVerified: true
    });
    const cust = await CustomerModel.create({
      tenantId: tenantA.tenant._id,
      branchId: tenantA.branch._id,
      userId: custUser._id,
      customerCode: 'CUST-99001',
      firstName: 'Aarav',
      lastName: 'Mehta',
      fullName: 'Aarav Mehta',
      email: 'member_portal@test.com',
      normalizedEmail: 'member_portal@test.com',
      phone: '9988776655',
      normalizedPhone: '9988776655',
      countryCallingCode: '+91',
      status: 'ACTIVE'
    });
    customerAId = cust._id.toString();
    await TenantMembershipModel.create({
      userId: custUser._id,
      tenantId: tenantA.tenant._id,
      role: TenantRole.CUSTOMER,
      status: 'ACTIVE'
    });
    const custSession = await SessionModel.create({
      userId: custUser._id,
      tenantId: tenantA.tenant._id,
      refreshTokenHash: CryptoUtil.hashRefreshToken(CryptoUtil.generateRefreshToken()),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });
    customerAToken = JwtUtil.signAccessToken({
      userId: custUser._id.toString(),
      sessionId: custSession._id.toString(),
      tenantId: tenantA.tenant._id.toString(),
      role: TenantRole.CUSTOMER
    });

    // Create Super Admin session
    const saUser = await UserModel.findOneAndUpdate(
      { email: env.SUPER_ADMIN_EMAIL.toLowerCase() },
      {
        $set: {
          name: 'Platform Super Admin',
          platformRole: PlatformRole.SUPER_ADMIN,
          status: 'ACTIVE',
          isEmailVerified: true
        }
      },
      { upsert: true, new: true }
    );
    const saSession = await SessionModel.create({
      userId: saUser._id,
      tenantId: null,
      refreshTokenHash: CryptoUtil.hashRefreshToken(CryptoUtil.generateRefreshToken()),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });
    superAdminToken = JwtUtil.signAccessToken({
      userId: saUser._id.toString(),
      sessionId: saSession._id.toString(),
      role: PlatformRole.SUPER_ADMIN
    });
  });

  it('1. Rejects unauthenticated access to notifications endpoints', async () => {
    const res = await request.get('/api/v1/notifications');
    expect(res.status).toBe(401);
  });

  it('2. Creates notifications on customer creation without blocking if EmailService throws', async () => {
    const spy = vi.spyOn(EmailService, 'send').mockRejectedValueOnce(new Error('SMTP timeout'));

    const res = await request
      .post('/api/v1/customers')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        firstName: 'Kiran',
        lastName: 'Desai',
        phone: '9123456780',
        email: 'kiran.desai@example.com'
      });

    expect(res.status).toBe(201);

    let items: any[] = [];
    for (let i = 0; i < 15; i++) {
      await waitTick();
      const notifRes = await request
        .get('/api/v1/notifications')
        .set('Authorization', `Bearer ${tenantA.accessToken}`);
      expect(notifRes.status).toBe(200);
      items = notifRes.body.data.items;
      if (items.some((n: any) => n.eventType === 'CUSTOMER_REGISTERED')) break;
    }
    spy.mockRestore();

    expect(
      items.some((n: any) => n.eventType === 'CUSTOMER_REGISTERED' && n.title.includes('Kiran Desai'))
    ).toBe(true);
  });

  it('3. Supports unread count, filtering, mark single read, mark all read, and dismiss', async () => {
    await NotificationService.trigger({
      tenantId: tenantA.tenant._id,
      branchId: branchA2._id,
      category: NotificationCategory.PAYMENT,
      eventType: 'PAYMENT_RECEIVED',
      priority: NotificationPriority.HIGH,
      title: 'West Branch Payment',
      message: 'Collected ₹2,500',
      actionUrl: 'https://evil.example/redirect', // Should be stripped!
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
    });

    const listRes = await request
      .get(`/api/v1/notifications?branchId=${branchA2._id.toString()}&category=PAYMENT`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items.length).toBe(1);
    const notif = listRes.body.data.items[0];
    expect(notif.actionUrl).toBeUndefined();

    const unreadRes = await request
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(unreadRes.status).toBe(200);
    expect(unreadRes.body.data.unreadCount).toBeGreaterThanOrEqual(1);

    const markRes = await request
      .patch(`/api/v1/notifications/${notif._id}/read`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(markRes.status).toBe(200);
    expect(markRes.body.data.notification.isRead).toBe(true);

    const dismissRes = await request
      .delete(`/api/v1/notifications/${notif._id}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(dismissRes.status).toBe(200);

    const afterDismiss = await request
      .get(`/api/v1/notifications/${notif._id}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(afterDismiss.status).toBe(404);

    const markAllRes = await request
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({});
    expect(markAllRes.status).toBe(200);

    const zeroUnread = await request
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(zeroUnread.body.data.unreadCount).toBe(0);
  });

  it('4. Enforces tenant, customer, role, and Super Admin isolation', async () => {
    const ownerBNotif = await NotificationService.trigger({
      tenantId: tenantB.tenant._id,
      category: NotificationCategory.INVOICE,
      eventType: 'INVOICE_GENERATED',
      title: 'Tenant B Secret Invoice',
      message: 'Confidential B amount',
      idempotencyKey: 'tenant_b_secret_inv',
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
    });
    expect(ownerBNotif.inAppCreated).toBe(1);

    const bDoc = await NotificationModel.findOne({ idempotencyKey: 'tenant_b_secret_inv' });
    expect(bDoc).not.toBeNull();

    // Tenant A tries to read/mark/dismiss Tenant B notification
    const crossRead = await request
      .get(`/api/v1/notifications/${bDoc!._id}`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(crossRead.status).toBe(404);

    const crossMark = await request
      .patch(`/api/v1/notifications/${bDoc!._id}/read`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(crossMark.status).toBe(404);

    // Tenant A customer gets their own customer notification but NOT staff notifications
    await NotificationService.trigger({
      tenantId: tenantA.tenant._id,
      category: NotificationCategory.PAYMENT,
      eventType: 'PAYMENT_RECEIVED',
      title: 'Customer Payment Receipt',
      message: 'Your receipt is ready.',
      idempotencyKey: 'cust_a_receipt_1',
      target: { type: 'CUSTOMER', customerId: customerAId }
    });

    const custInbox = await request
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${customerAToken}`);
    expect(custInbox.status).toBe(200);
    expect(custInbox.body.data.items.some((i: any) => i.title === 'Customer Payment Receipt')).toBe(true);
    expect(custInbox.body.data.items.some((i: any) => i.eventType === 'CUSTOMER_REGISTERED')).toBe(false);

    // Tenant user cannot access Super Admin notifications
    const forbiddenSa = await request
      .get('/api/v1/super-admin/notifications')
      .set('Authorization', `Bearer ${tenantA.accessToken}`);
    expect(forbiddenSa.status).toBe(403);

    // Super Admin sees platform alert, NOT Tenant B alerts
    await NotificationService.trigger({
      category: NotificationCategory.SYSTEM,
      eventType: 'NEW_TENANT_REGISTERED',
      title: 'Platform Alert Test',
      message: 'Platform event',
      idempotencyKey: 'sa_platform_test_1',
      target: { type: 'SUPER_ADMIN' }
    });

    const saInbox = await request
      .get('/api/v1/super-admin/notifications')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(saInbox.status).toBe(200);
    expect(saInbox.body.data.items.some((i: any) => i.title === 'Platform Alert Test')).toBe(true);
    expect(saInbox.body.data.items.some((i: any) => i.title === 'Tenant B Secret Invoice')).toBe(false);
  });

  it('5. Enforces notification preferences, routine check-in toggle, RBAC on tenant defaults, and critical alert bypass', async () => {
    // Non-owner/admin (Receptionist) cannot change TENANT_DEFAULT
    const deniedDefault = await request
      .patch('/api/v1/notification-preferences')
      .set('Authorization', `Bearer ${receptionistAToken}`)
      .send({
        scope: 'TENANT_DEFAULT',
        routineAttendanceAlertsEnabled: false
      });
    expect(deniedDefault.status).toBe(403);

    // Owner disables routine attendance check-in/out alerts tenant-wide & turns off SECURITY (should be forced ON!)
    const updatePref = await request
      .patch('/api/v1/notification-preferences')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        scope: 'TENANT_DEFAULT',
        routineAttendanceAlertsEnabled: false,
        categoryPreferences: {
          SECURITY: { inApp: false, email: false }
        }
      });
    expect(updatePref.status).toBe(200);
    expect(updatePref.body.data.tenantDefaults.routineAttendanceAlertsEnabled).toBe(false);
    expect(updatePref.body.data.tenantDefaults.categoryPreferences.SECURITY.inApp).toBe(true);

    const routineResult = await NotificationService.trigger({
      tenantId: tenantA.tenant._id,
      category: NotificationCategory.ATTENDANCE,
      eventType: 'ATTENDANCE_CHECK_IN',
      priority: NotificationPriority.LOW,
      title: 'Muted Check-In',
      message: 'Should be suppressed by routine preference',
      idempotencyKey: 'muted_checkin_test',
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
    });
    expect(routineResult.inAppCreated).toBe(0);

    // Critical alert (TENANT_SUSPENDED) MUST NOT be suppressed even if subscription category disabled
    await request
      .patch('/api/v1/notification-preferences')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        scope: 'USER',
        channels: { inApp: false, email: false }
      });

    const criticalRes = await NotificationService.trigger({
      tenantId: tenantA.tenant._id,
      category: NotificationCategory.SUBSCRIPTION,
      eventType: 'TENANT_SUSPENDED',
      priority: NotificationPriority.CRITICAL,
      title: 'Critical Suspension Notice',
      message: 'Account suspended',
      idempotencyKey: 'critical_suspend_bypass',
      target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
    });
    expect(criticalRes.inAppCreated).toBe(1);

    // Restore user channels
    await request
      .patch('/api/v1/notification-preferences')
      .set('Authorization', `Bearer ${tenantA.accessToken}`)
      .send({
        scope: 'USER',
        channels: { inApp: true, email: true }
      });
  });

  it('6. Prevents duplicate notifications under concurrent triggers & tracks email retry workflow', async () => {
    const emailSpy = vi
      .spyOn(EmailService, 'send')
      .mockResolvedValueOnce({ success: false, error: 'Temporary 503', provider: 'mock' })
      .mockResolvedValueOnce({ success: true, messageId: 'retry-msg-1', provider: 'mock' });

    // Concurrent idempotent triggers
    await Promise.all([
      NotificationService.trigger({
        tenantId: tenantA.tenant._id,
        category: NotificationCategory.INVOICE,
        eventType: 'INVOICE_GENERATED',
        priority: NotificationPriority.HIGH,
        title: 'Concurrent Invoice Alert',
        message: 'Only one notification and email should be created',
        idempotencyKey: 'concurrent_inv_key_1',
        target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
      }),
      NotificationService.trigger({
        tenantId: tenantA.tenant._id,
        category: NotificationCategory.INVOICE,
        eventType: 'INVOICE_GENERATED',
        priority: NotificationPriority.HIGH,
        title: 'Concurrent Invoice Alert',
        message: 'Only one notification and email should be created',
        idempotencyKey: 'concurrent_inv_key_1',
        target: { type: 'TENANT_STAFF', roles: [TenantRole.OWNER] }
      })
    ]);

    const notifs = await NotificationModel.find({
      tenantId: tenantA.tenant._id,
      idempotencyKey: 'concurrent_inv_key_1'
    });
    expect(notifs.length).toBe(1);

    const delivery = await NotificationDeliveryModel.findOne({
      tenantId: tenantA.tenant._id,
      idempotencyKey: 'concurrent_inv_key_1'
    });
    expect(delivery).not.toBeNull();
    expect(delivery!.status).toBe(NotificationDeliveryStatus.RETRYING);

    // Force due retry timestamp and trigger manual/background retry
    const retryRes = await request
      .post(`/api/v1/notifications/deliveries/${delivery!._id.toString()}/retry`)
      .set('Authorization', `Bearer ${tenantA.accessToken}`);

    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data.delivery.status).toBe(NotificationDeliveryStatus.SENT);
    expect(retryRes.body.data.delivery.attempts).toBe(2);

    emailSpy.mockRestore();
  });

  it('7. Runs NotificationReminderJob idempotently for expiring memberships, overdue invoices, stale attendance, and unresolved feedback', async () => {
    const now = new Date();
    const inThreeDays = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const eighteenHoursAgo = new Date(now.getTime() - 18 * 60 * 60 * 1000);
    const threeDaysAgo = new Date(now.getTime() - 72 * 60 * 60 * 1000);

    await CustomerMembershipModel.create({
      tenantId: tenantA.tenant._id,
      customerId: customerAId,
      branchId: tenantA.branch._id,
      membershipNumber: 'MEM-JOB-1',
      category: 'GYM_FITNESS',
      startDate: yesterday,
      endDate: inThreeDays,
      basePrice: 100000,
      totalAmount: 100000,
      currency: 'INR',
      status: CustomerMembershipStatus.ACTIVE,
      billingInterval: BillingInterval.ONE_TIME,
      currentBillingPeriod: {
        periodIndex: 1,
        totalPeriods: 1,
        startDate: yesterday,
        endDate: inThreeDays
      },
      planSnapshot: {
        name: 'Gold Monthly',
        duration: 1,
        durationUnit: PlanDurationUnit.MONTHS,
        price: 100000,
        currency: 'INR'
      },
      createdBy: tenantA.user._id,
      updatedBy: tenantA.user._id
    });

    await InvoiceModel.create({
      tenantId: tenantA.tenant._id,
      invoiceNumber: 'INV-OVERDUE-1',
      customerId: customerAId,
      issueDate: threeDaysAgo,
      dueDate: yesterday,
      businessSnapshot: { name: tenantA.tenant.name, category: tenantA.tenant.category },
      customerSnapshot: {
        customerCode: 'CUST-99001',
        fullName: 'Aarav Mehta',
        phone: '9988776655'
      },
      lineItems: [
        {
          description: 'Electricity Charges',
          type: InvoiceLineItemType.CUSTOM_CHARGE,
          quantity: 1,
          unitPrice: 50000,
          totalPrice: 50000,
          currency: 'INR'
        }
      ],
      subtotal: 50000,
      totalAmount: 50000,
      paidAmount: 0,
      outstandingBalance: 50000,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: tenantA.user._id,
      updatedBy: tenantA.user._id
    });

    await AttendanceModel.create({
      tenantId: tenantA.tenant._id,
      branchId: tenantA.branch._id,
      customerId: customerAId,
      checkedInAt: eighteenHoursAgo,
      attendanceDate: eighteenHoursAgo.toISOString().slice(0, 10),
      status: AttendanceStatus.OPEN,
      checkInMethod: AttendanceMethod.MANUAL,
      createdBy: tenantA.user._id,
      updatedBy: tenantA.user._id
    });

    await ReviewFeedbackModel.create({
      tenantId: tenantA.tenant._id,
      branchId: tenantA.branch._id,
      customerId: customerAId,
      customerName: 'Aarav Mehta',
      rating: 2,
      feedbackText: 'AC not cooling properly',
      feedbackStatus: FeedbackStatus.NEW,
      source: FeedbackSource.PUBLIC_QR,
      publicReviewLinkShown: true,
      submittedAt: threeDaysAgo
    });

    const firstRun = await NotificationReminderJob.execute();
    expect(firstRun.lockAcquired).toBe(true);
    expect(firstRun.membershipReminders).toBeGreaterThanOrEqual(2);
    expect(firstRun.overdueInvoiceAlerts).toBeGreaterThanOrEqual(2);
    expect(firstRun.incompleteAttendanceAlerts).toBeGreaterThanOrEqual(1);
    expect(firstRun.unresolvedFeedbackAlerts).toBeGreaterThanOrEqual(1);

    // Second run MUST send zero duplicate reminders
    const secondRun = await NotificationReminderJob.execute();
    expect(secondRun.lockAcquired).toBe(true);
    expect(secondRun.membershipReminders).toBe(0);
    expect(secondRun.overdueInvoiceAlerts).toBe(0);
    expect(secondRun.incompleteAttendanceAlerts).toBe(0);
    expect(secondRun.unresolvedFeedbackAlerts).toBe(0);
  });
});
