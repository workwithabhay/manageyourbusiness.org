import { Router, Request, Response, NextFunction } from 'express';
import { Types } from 'mongoose';
import { EmailService } from '../../integrations/email/email.service';
import { MockEmailProvider } from '../../integrations/email/mock.provider';
import { UserModel } from '../users/user.model';
import { TenantModel } from '../tenants/tenant.model';
import { BranchModel } from '../branches/branch.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { CustomerModel } from '../customers/customer.model';
import { InvoiceModel } from '../invoices/invoice.model';
import { PaymentModel } from '../payments/payment.model';
import { AttendanceModel } from '../attendance/attendance.model';
import { InvoiceStatus } from '../../shared/enums/invoice.enum';
import { PaymentMethod, PaymentStatus } from '../../shared/enums/payment.enum';
import { AttendanceMethod, AttendanceStatus } from '../../shared/enums/attendance.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { SubscriptionStatus } from '../../shared/enums/subscriptionStatus.enum';

export const testHelpersRoutes = Router();

/**
 * Strict fail-closed guard: ONLY active in NODE_ENV=test with explicit flag and shared secret.
 */
testHelpersRoutes.use((req: Request, res: Response, next: NextFunction) => {
  if (
    process.env.NODE_ENV !== 'test' ||
    process.env.ENABLE_E2E_TEST_HELPERS !== 'true' ||
    !process.env.E2E_TEST_SECRET
  ) {
    res.status(404).json({ success: false, message: 'Not found' });
    return;
  }

  const providedSecret = req.headers['x-e2e-secret'];
  if (typeof providedSecret !== 'string' || providedSecret !== process.env.E2E_TEST_SECRET) {
    res.status(403).json({ success: false, message: 'Forbidden test helper access' });
    return;
  }

  next();
});

testHelpersRoutes.get('/latest-otp', (req: Request, res: Response) => {
  const email = String(req.query.email || '').toLowerCase().trim();
  if (!email) {
    res.status(400).json({ success: false, message: 'email query param is required' });
    return;
  }

  const provider = EmailService.getProvider();
  if (!(provider instanceof MockEmailProvider)) {
    res.status(500).json({ success: false, message: 'MockEmailProvider is not active' });
    return;
  }

  const matching = provider.sentEmails.filter(
    (m) => m.to.toLowerCase().trim() === email
  );
  const latest = matching[matching.length - 1];
  if (!latest) {
    res.status(404).json({ success: false, message: 'No OTP email found for recipient' });
    return;
  }

  const textMatch = latest.text?.match(/\b(\d{6})\b/);
  const htmlMatch = latest.html?.match(/class="otp-code">(\d{6})</);
  const otp = textMatch?.[1] || htmlMatch?.[1];

  if (!otp) {
    res.status(404).json({ success: false, message: 'No 6-digit OTP found in email' });
    return;
  }

  res.status(200).json({
    success: true,
    data: { email, otp, subject: latest.subject }
  });
});

testHelpersRoutes.get('/latest-email', (req: Request, res: Response) => {
  const email = String(req.query.email || '').toLowerCase().trim();
  if (!email) {
    res.status(400).json({ success: false, message: 'email query param is required' });
    return;
  }

  const provider = EmailService.getProvider();
  if (!(provider instanceof MockEmailProvider)) {
    res.status(500).json({ success: false, message: 'MockEmailProvider is not active' });
    return;
  }

  const matching = provider.sentEmails.filter(
    (m) => m.to.toLowerCase().trim() === email
  );
  if (matching.length === 0) {
    res.status(404).json({ success: false, message: 'No email found for recipient' });
    return;
  }

  const latest = matching[matching.length - 1];
  res.status(200).json({
    success: true,
    data: {
      to: latest.to,
      subject: latest.subject,
      text: latest.text,
      html: latest.html,
      count: matching.length
    }
  });
});

testHelpersRoutes.post('/clear-otps', (_req: Request, res: Response) => {
  const provider = EmailService.getProvider();
  if (provider instanceof MockEmailProvider) {
    provider.clear();
  }
  res.status(200).json({ success: true });
});

testHelpersRoutes.post('/set-tenant-state', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email, tenantStatus, subscriptionStatus, currentPeriodEnd } = req.body || {};
    const user = await UserModel.findOne({ email: String(email || '').toLowerCase().trim() });
    if (!user) {
      res.status(404).json({ success: false, message: 'User not found' });
      return;
    }

    const tenant = await TenantModel.findOne({ ownerUserId: user._id });
    if (!tenant) {
      res.status(404).json({ success: false, message: 'Tenant not found' });
      return;
    }

    if (tenantStatus) {
      tenant.status = tenantStatus as TenantStatus;
      tenant.suspension = {
        ...tenant.suspension,
        isSuspended: tenantStatus === TenantStatus.SUSPENDED,
        reason: tenantStatus === TenantStatus.SUSPENDED ? 'E2E suspension test' : undefined
      };
      await tenant.save();
    }

    if (subscriptionStatus || currentPeriodEnd) {
      const sub = await SaasSubscriptionModel.findOne({ tenantId: tenant._id }).sort({ createdAt: -1 });
      if (sub) {
        if (subscriptionStatus) sub.status = subscriptionStatus as SubscriptionStatus;
        if (currentPeriodEnd) sub.currentPeriodEnd = new Date(currentPeriodEnd);
        await sub.save();
      }
    }

    res.status(200).json({
      success: true,
      data: { tenantId: tenant._id.toString(), status: tenant.status }
    });
  } catch (err) {
    next(err);
  }
});

testHelpersRoutes.post('/seed-analytics', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { email } = req.body || {};
    const user = await UserModel.findOne({ email: String(email || '').toLowerCase().trim() });
    if (!user) {
      res.status(404).json({ success: false, message: 'User not found' });
      return;
    }

    const tenant = await TenantModel.findOne({ ownerUserId: user._id });
    if (!tenant) {
      res.status(404).json({ success: false, message: 'Tenant not found' });
      return;
    }

    const branch = await BranchModel.findOne({ tenantId: tenant._id });
    const branchId = branch?._id || new Types.ObjectId();
    const phoneDigits = `999${Math.floor(1000000 + Math.random() * 8999999)}`;

    const customer = await CustomerModel.create({
      tenantId: tenant._id,
      branchId,
      customerCode: `E2E-${Date.now().toString(36).toUpperCase()}`,
      firstName: 'Analytics',
      lastName: 'SeedMember',
      fullName: 'Analytics SeedMember',
      phone: phoneDigits,
      normalizedPhone: phoneDigits,
      countryCallingCode: '+91',
      isDefaulter: true
    });

    const businessSnapshot = {
      name: tenant.name,
      category: tenant.category,
      address: tenant.address
    };
    const customerSnapshot = {
      customerCode: customer.customerCode,
      fullName: customer.fullName,
      phone: customer.phone
    };

    // Invoice 1: Paid 150000 paise (₹1,500), Refunded 25000 paise (₹250) -> Net 125000 paise (₹1,250)
    const inv1Number = `E2E-INV-${Date.now()}-1`;
    const inv1 = await InvoiceModel.create({
      tenantId: tenant._id,
      invoiceNumber: inv1Number,
      customerId: customer._id,
      issueDate: new Date(),
      dueDate: new Date(),
      businessSnapshot,
      customerSnapshot,
      lineItems: [],
      subtotal: 150000,
      discountTotal: 0,
      taxTotal: 0,
      totalAmount: 150000,
      paidAmount: 150000,
      outstandingBalance: 0,
      currency: 'INR',
      status: InvoiceStatus.PAID,
      createdBy: user._id,
      updatedBy: user._id
    });

    await PaymentModel.create({
      tenantId: tenant._id,
      branchId,
      customerId: customer._id,
      paymentNumber: `PAY-E2E-${Date.now()}`,
      invoiceAllocations: [
        { invoiceId: inv1._id, invoiceNumber: inv1Number, amount: 150000 }
      ],
      totalAmount: 150000,
      refundedAmount: 25000,
      currency: 'INR',
      method: PaymentMethod.UPI,
      status: PaymentStatus.PARTIALLY_REFUNDED,
      paymentDate: new Date(),
      reference: `E2E-UPI-${Date.now()}`,
      recordedBy: user._id
    });

    // Invoice 2: Unpaid 50000 paise (₹500) outstanding
    await InvoiceModel.create({
      tenantId: tenant._id,
      invoiceNumber: `E2E-INV-${Date.now()}-2`,
      customerId: customer._id,
      issueDate: new Date(),
      dueDate: new Date(),
      businessSnapshot,
      customerSnapshot,
      lineItems: [],
      subtotal: 50000,
      discountTotal: 0,
      taxTotal: 0,
      totalAmount: 50000,
      paidAmount: 0,
      outstandingBalance: 50000,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: user._id,
      updatedBy: user._id
    });

    const todayYmd = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());

    await AttendanceModel.create({
      tenantId: tenant._id,
      branchId,
      customerId: customer._id,
      attendanceDate: todayYmd,
      checkedInAt: new Date(Date.now() - 45 * 60 * 1000),
      checkedOutAt: new Date(),
      durationSeconds: 2700,
      checkInMethod: AttendanceMethod.MANUAL,
      checkOutMethod: AttendanceMethod.MANUAL,
      status: AttendanceStatus.COMPLETED
    });

    res.status(201).json({
      success: true,
      data: {
        expectedNetCollectedPaise: 125000,
        expectedTotalCollectedPaise: 150000,
        expectedRefundedPaise: 25000,
        expectedOutstandingPaise: 50000,
        expectedDefaulterCount: 1,
        expectedCheckIns: 1
      }
    });
  } catch (err) {
    next(err);
  }
});
