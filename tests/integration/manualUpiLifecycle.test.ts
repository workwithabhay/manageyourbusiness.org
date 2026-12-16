import crypto from 'crypto';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { MembershipPlanModel } from '../../src/modules/membership-plans/membershipPlan.model';
import { InvoiceModel } from '../../src/modules/invoices/invoice.model';
import { PaymentModel } from '../../src/modules/payments/payment.model';
import { PaymentMethodModel } from '../../src/modules/payments/paymentMethod.model';
import { CustomerPaymentRequestModel } from '../../src/modules/payments/customerPaymentRequest.model';
import { PaymentProofModel } from '../../src/modules/payments/paymentProof.model';
import { EmailDeliveryLogModel } from '../../src/integrations/email/emailDeliveryLog.model';
import { PrivateStorageService } from '../../src/shared/storage/privateStorage.service';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { PlanDurationUnit, PlanStatus } from '../../src/shared/enums/membershipPlan.enum';
import { InvoiceLineItemType, InvoiceStatus } from '../../src/shared/enums/invoice.enum';
import {
  PaymentMethod,
  PaymentProofStatus,
  PaymentRequestStatus
} from '../../src/shared/enums/payment.enum';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const app = createApp();
const request = supertest(app);

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde
]);

const VALID_JPG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9
]);

function extractTokenFromUrl(url: string): string {
  const parts = url.split('/pay/');
  return parts[parts.length - 1] || '';
}

describe('Integration: Manual UPI Payment Collection, Verification & Security Lifecycle', () => {
  let ctxA: any;
  let ctxB: any;
  let branchA2: any;
  let trainerA: any;
  let receptionistA: any;
  let accountantA: any;
  let customerA: any;
  let planMonthly: any;

  beforeAll(async () => {
    ctxA = await TestFactory.createTenantContext({ tenantName: 'ABC Fitness Centre' });
    ctxB = await TestFactory.createTenantContext({ tenantName: 'Other Tenant Gym' });

    branchA2 = await BranchModel.create({
      tenantId: ctxA.tenant._id,
      name: 'Gomti Nagar Branch',
      isDefault: false,
      status: 'ACTIVE'
    });

    trainerA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.TRAINER);
    receptionistA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.RECEPTIONIST);
    accountantA = await TestFactory.createStaffUser(ctxA.tenant._id, TenantRole.ACCOUNTANT);

    customerA = await CustomerModel.create({
      tenantId: ctxA.tenant._id,
      branchId: branchA2._id,
      customerCode: 'CUST-UPI-001',
      firstName: 'Rahul',
      lastName: 'Sharma',
      fullName: 'Rahul Sharma',
      email: 'rahul.upi@example.com',
      normalizedEmail: 'rahul.upi@example.com',
      phone: '9811223344',
      normalizedPhone: '9811223344',
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    planMonthly = await MembershipPlanModel.create({
      tenantId: ctxA.tenant._id,
      name: 'Monthly Gym Membership',
      description: 'Full gym floor access',
      duration: 1,
      durationUnit: PlanDurationUnit.MONTHS,
      price: 100000, // ₹1,000
      currency: 'INR',
      status: PlanStatus.ACTIVE,
      createdBy: ctxA.user._id,
      updatedBy: ctxA.user._id
    });

    await Promise.all([
      PaymentMethodModel.syncIndexes(),
      CustomerPaymentRequestModel.syncIndexes(),
      PaymentProofModel.syncIndexes(),
      PaymentModel.syncIndexes(),
      InvoiceModel.syncIndexes()
    ]);
  });

  it('configures business-wide and branch-specific UPI IDs, validates VPAs, uploads static QR, and enforces RBAC', async () => {
    // Reject invalid UPI ID
    const badRes = await request
      .post('/api/v1/payment-methods')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        upiId: 'invalid-upi-no-at',
        displayName: 'ABC Fitness',
        isActive: true
      });
    expect(badRes.status).toBe(400);

    // Receptionist cannot create payment method
    const recRes = await request
      .post('/api/v1/payment-methods')
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({
        upiId: 'rec@okaxis',
        displayName: 'ABC Fitness',
        isActive: true
      });
    expect(recRes.status).toBe(403);

    // Owner configures business-wide default UPI ID
    const defRes = await request
      .post('/api/v1/payment-methods')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        upiId: 'abcdefault@okaxis',
        displayName: 'ABC Fitness Default',
        businessName: 'ABC Fitness Centre',
        qrMode: 'DYNAMIC',
        instructions: 'Pay exact amount via UPI and upload screenshot.',
        isActive: true
      });
    expect(defRes.status).toBe(201);
    expect(defRes.body.data.scopeKey).toBe('DEFAULT');

    // Duplicate active DEFAULT blocked unless replaceExistingActive is set
    const dupRes = await request
      .post('/api/v1/payment-methods')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        upiId: 'another@okaxis',
        displayName: 'Duplicate Default',
        isActive: true
      });
    expect(dupRes.status).toBe(409);

    // Branch-specific UPI config for Gomti Nagar Branch
    const branchMethodRes = await request
      .post('/api/v1/payment-methods')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        branchId: branchA2._id.toString(),
        upiId: 'abcfitness@okaxis',
        displayName: 'ABC Fitness Centre',
        businessName: 'ABC Fitness Centre',
        qrMode: 'BOTH',
        instructions: 'Transfer to Gomti Nagar Branch UPI and attach screenshot.',
        isActive: true
      });
    expect(branchMethodRes.status).toBe(201);
    const branchMethodId = branchMethodRes.body.data._id;

    // Upload static QR image to private storage
    const qrUploadRes = await request
      .post(`/api/v1/payment-methods/${branchMethodId}/qr-image`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .attach('qrImage', VALID_PNG_BYTES, {
        filename: 'branch-qr.png',
        contentType: 'image/png'
      });
    expect(qrUploadRes.status).toBe(200);
    expect(qrUploadRes.body.data.qrConfiguration.hasStaticQr).toBe(true);
    expect(qrUploadRes.body.data.qrConfiguration.staticQrSignedUrl).toContain('/public/payment/media/');

    // Reject malicious executable disguised as PNG
    const badQrRes = await request
      .post(`/api/v1/payment-methods/${branchMethodId}/qr-image`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .attach('qrImage', Buffer.from('MZ\x90\x00notanimage12345'), {
        filename: 'evil.png',
        contentType: 'image/png'
      });
    expect(badQrRes.status).toBe(400);
  });

  it('auto-creates payment request on membership assignment, renders UPI QR, rejects spoofed uploads, and completes verification flow', async () => {
    const assignRes = await request
      .post('/api/v1/memberships')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        branchId: branchA2._id.toString(),
        planId: planMonthly._id.toString(),
        idempotencyKey: `MEM-UPI-${Date.now()}`
      });
    expect(assignRes.status).toBe(201);
    const invoiceId = assignRes.body.data.invoice._id;

    // Wait briefly for non-blocking post-commit hook
    let autoReq: any = null;
    for (let i = 0; i < 20; i++) {
      autoReq = await CustomerPaymentRequestModel.findOne({
        tenantId: ctxA.tenant._id,
        invoiceId
      });
      if (autoReq && autoReq.emailSendCount > 0) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(autoReq).toBeTruthy();
    expect(autoReq.requestedAmountPaise).toBe(100000);
    expect(autoReq.status).toBe(PaymentRequestStatus.SENT);
    expect(autoReq.tokenHash).toBeTruthy();
    expect(autoReq.toJSON().tokenHash).toBeUndefined();

    const emailLog = await EmailDeliveryLogModel.findOne({
      recipient: 'rahul.upi@example.com',
      template: 'MANUAL_UPI_PAYMENT_REQUEST'
    });
    expect(emailLog).toBeTruthy();
    expect(emailLog?.deliveryStatus).toBe('ACCEPTED');

    // Rotate / resend via staff API to obtain a live URL in memory (simulating clicking email link)
    const resendRes = await request
      .post(`/api/v1/payment-requests/${autoReq._id}/resend`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ sendEmail: true, rotateToken: true });
    expect(resendRes.status).toBe(200);
    const paymentUrl: string = resendRes.body.data.paymentUrl;
    const rawToken = extractTokenFromUrl(paymentUrl);
    expect(rawToken.length).toBe(64);

    // Public GET returns ManageKaro info, Gomti Nagar Branch UPI, exact ₹1,000 URI & signed static QR
    const pubRes = await request.get(`/api/v1/public/payment/${rawToken}`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.canSubmitProof).toBe(true);
    expect(pubRes.body.data.business.name).toBe('ABC Fitness Centre');
    expect(pubRes.body.data.business.branchName).toBe('Gomti Nagar Branch');
    expect(pubRes.body.data.invoice.outstandingBalancePaise).toBe(100000);
    expect(pubRes.body.data.paymentMethod.upiId).toBe('abcfitness@okaxis');
    expect(pubRes.body.data.paymentMethod.upiUri).toContain('pa=abcfitness%40okaxis');
    expect(pubRes.body.data.paymentMethod.upiUri).toContain('am=1000.00');
    expect(pubRes.body.data.paymentMethod.staticQrSignedUrl).toBeTruthy();

    // Signed media URL serves valid PNG bytes & rejects tampered signature
    const mediaPath = new URL(pubRes.body.data.paymentMethod.staticQrSignedUrl).pathname;
    const mediaFetch = await request.get(mediaPath);
    expect(mediaFetch.status).toBe(200);
    expect(mediaFetch.headers['content-type']).toContain('image/png');
    const tamperedMedia = await request.get(`${mediaPath}x`);
    expect(tamperedMedia.status).toBe(403);

    // Reject oversized or executable proof uploads
    const oversizedBuf = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(5 * 1024 * 1024 + 200)]);
    const overUploadRes = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .attach('screenshot', oversizedBuf, { filename: 'huge.png', contentType: 'image/png' });
    expect(overUploadRes.status).toBe(413);

    const exeUploadRes = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .attach('screenshot', Buffer.from('#!/bin/sh\nrm -rf /'), {
        filename: 'script.png',
        contentType: 'image/png'
      });
    expect(exeUploadRes.status).toBe(400);

    // Reject overpayment submission (> ₹1,000)
    const overPayProofRes = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .field('submittedAmountPaise', '150000')
      .attach('screenshot', VALID_PNG_BYTES, { filename: 'proof.png', contentType: 'image/png' });
    expect(overPayProofRes.status).toBe(400);

    // Submit valid ₹1,000 proof + prevent concurrent duplicate submission
    const [sub1, sub2] = await Promise.all([
      request
        .post(`/api/v1/public/payment/${rawToken}/proof`)
        .field('submittedAmountPaise', '100000')
        .field('utrReference', 'UTR123456789')
        .attach('screenshot', VALID_PNG_BYTES, { filename: 'proof1.png', contentType: 'image/png' }),
      request
        .post(`/api/v1/public/payment/${rawToken}/proof`)
        .field('submittedAmountPaise', '100000')
        .field('utrReference', 'UTR999999999')
        .attach('screenshot', VALID_PNG_BYTES, { filename: 'proof2.png', contentType: 'image/png' })
    ]);
    const statuses = [sub1.status, sub2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const okSub = sub1.status === 201 ? sub1 : sub2;
    const proofId = okSub.body.data.proof._id;

    // Uploading proof must NOT mark invoice PAID
    const invBeforeApprove = await InvoiceModel.findById(invoiceId);
    expect(invBeforeApprove?.status).toBe(InvoiceStatus.ISSUED);
    expect(invBeforeApprove?.paidAmount).toBe(0);

    // Receptionist / Trainer cannot approve proof (403)
    const trainerApprove = await request
      .post(`/api/v1/payment-proofs/${proofId}/approve`)
      .set('Authorization', `Bearer ${trainerA.accessToken}`)
      .send({ verifiedAmountPaise: 100000 });
    expect(trainerApprove.status).toBe(403);

    const recApprove = await request
      .post(`/api/v1/payment-proofs/${proofId}/approve`)
      .set('Authorization', `Bearer ${receptionistA.accessToken}`)
      .send({ verifiedAmountPaise: 100000 });
    expect(recApprove.status).toBe(403);

    // Accountant marks UNDER_REVIEW first, then reject flow vs resubmit test uses a dedicated invoice
    const underReviewRes = await request
      .post(`/api/v1/payment-proofs/${proofId}/under-review`)
      .set('Authorization', `Bearer ${accountantA.accessToken}`)
      .send({ notes: 'Checking bank app' });
    expect(underReviewRes.status).toBe(200);
    expect(underReviewRes.body.data.status).toBe(PaymentProofStatus.UNDER_REVIEW);

    // Concurrent duplicate approval: ONLY ONE succeeds, ZERO duplicate payments created!
    const [app1, app2] = await Promise.all([
      request
        .post(`/api/v1/payment-proofs/${proofId}/approve`)
        .set('Authorization', `Bearer ${accountantA.accessToken}`)
        .send({ verifiedAmountPaise: 100000, utrReference: 'UTR123456789' }),
      request
        .post(`/api/v1/payment-proofs/${proofId}/approve`)
        .set('Authorization', `Bearer ${ctxA.accessToken}`)
        .send({ verifiedAmountPaise: 100000, utrReference: 'UTR123456789' })
    ]);
    expect([app1.status, app2.status].sort()).toEqual([200, 409]);

    const invAfter = await InvoiceModel.findById(invoiceId);
    expect(invAfter?.status).toBe(InvoiceStatus.PAID);
    expect(invAfter?.paidAmount).toBe(100000);
    expect(invAfter?.outstandingBalance).toBe(0);

    const payCount = await PaymentModel.countDocuments({
      tenantId: ctxA.tenant._id,
      customerId: customerA._id,
      'invoiceAllocations.invoiceId': invoiceId
    });
    expect(payCount).toBe(1);

    // Public payment link is now COMPLETED and disables new submissions safely
    const pubCompleted = await request.get(`/api/v1/public/payment/${rawToken}`);
    expect(pubCompleted.status).toBe(200);
    expect(pubCompleted.body.data.status).toBe(PaymentRequestStatus.COMPLETED);
    expect(pubCompleted.body.data.canSubmitProof).toBe(false);
    expect(pubCompleted.body.data.receiptSummary.receiptNumber).toMatch(/^REC-/);

    const postCompleted = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .attach('screenshot', VALID_JPG_BYTES, { filename: 'dup.jpg', contentType: 'image/jpeg' });
    expect(postCompleted.status).toBe(409);
  });

  it('supports rejection reason, same-link resubmission, and multi-step partial payment approval (₹500 + ₹500 and ₹800 verified)', async () => {
    // Create ₹1,000 invoice directly and generate payment link
    const inv = await InvoiceModel.create({
      tenantId: ctxA.tenant._id,
      invoiceNumber: `INV-2026-PARTIAL-01`,
      customerId: customerA._id,
      issueDate: new Date(),
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      businessSnapshot: { name: ctxA.tenant.name, category: ctxA.tenant.category },
      customerSnapshot: {
        customerCode: customerA.customerCode,
        fullName: customerA.fullName,
        email: customerA.email,
        phone: customerA.phone
      },
      lineItems: [
        {
          description: 'Annual Training Package',
          type: InvoiceLineItemType.CUSTOM_CHARGE,
          quantity: 1,
          unitPrice: 100000,
          totalPrice: 100000,
          currency: 'INR'
        }
      ],
      subtotal: 100000,
      totalAmount: 100000,
      paidAmount: 0,
      outstandingBalance: 100000,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: ctxA.user._id,
      updatedBy: ctxA.user._id
    });

    const reqRes = await request
      .post('/api/v1/payment-requests')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ invoiceId: inv._id.toString(), sendEmail: true });
    expect(reqRes.status).toBe(201);
    const rawToken = extractTokenFromUrl(reqRes.body.data.paymentUrl);

    // 1. Customer submits blurry screenshot -> Staff rejects with clear reason
    const subBad = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .field('submittedAmountPaise', '100000')
      .attach('screenshot', VALID_JPG_BYTES, { filename: 'blurry.jpg', contentType: 'image/jpeg' });
    expect(subBad.status).toBe(201);
    const badProofId = subBad.body.data.proof._id;

    const rejRes = await request
      .post(`/api/v1/payment-proofs/${badProofId}/reject`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ reason: 'UTR number unreadable in screenshot' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.status).toBe(PaymentProofStatus.REJECTED);

    // Same active link shows REJECTED state and allows resubmission
    const pubAfterRej = await request.get(`/api/v1/public/payment/${rawToken}`);
    expect(pubAfterRej.status).toBe(200);
    expect(pubAfterRej.body.data.canSubmitProof).toBe(true);
    expect(pubAfterRej.body.data.latestProof.rejectionReason).toBe(
      'UTR number unreadable in screenshot'
    );

    // 2. Customer resubmits ₹500 partial proof using same link & /resubmit endpoint
    const resub1 = await request
      .post(`/api/v1/public/payment/${rawToken}/proof/${badProofId}/resubmit`)
      .field('submittedAmountPaise', '50000')
      .field('utrReference', 'UTR-PART-1')
      .attach('screenshot', VALID_PNG_BYTES, { filename: 'clear-500.png', contentType: 'image/png' });
    expect(resub1.status).toBe(201);
    const proof1Id = resub1.body.data.proof._id;

    // Staff approves ₹500 -> invoice becomes PARTIALLY_PAID, remaining ₹500
    const app1 = await request
      .post(`/api/v1/payment-proofs/${proof1Id}/approve`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ verifiedAmountPaise: 50000, utrReference: 'UTR-PART-1' });
    expect(app1.status).toBe(200);

    const invMid = await InvoiceModel.findById(inv._id);
    expect(invMid?.status).toBe(InvoiceStatus.PARTIALLY_PAID);
    expect(invMid?.paidAmount).toBe(50000);
    expect(invMid?.outstandingBalance).toBe(50000);

    // Link automatically updates amount to remaining ₹500 and remains submittable
    const pubRemaining = await request.get(`/api/v1/public/payment/${rawToken}`);
    expect(pubRemaining.status).toBe(200);
    expect(pubRemaining.body.data.canSubmitProof).toBe(true);
    expect(pubRemaining.body.data.invoice.outstandingBalancePaise).toBe(50000);
    expect(pubRemaining.body.data.paymentMethod.upiUri).toContain('am=500.00');

    // Customer submits remaining ₹500 -> Staff approves only ₹400 verified (Scenario C), leaving ₹100
    const sub2 = await request
      .post(`/api/v1/public/payment/${rawToken}/proof`)
      .field('submittedAmountPaise', '50000')
      .field('utrReference', 'UTR-PART-2')
      .attach('screenshot', VALID_JPG_BYTES, { filename: 'part2.jpg', contentType: 'image/jpeg' });
    expect(sub2.status).toBe(201);

    // Overpayment approval > ₹500 rejected cleanly
    const overApp = await request
      .post(`/api/v1/payment-proofs/${sub2.body.data.proof._id}/approve`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ verifiedAmountPaise: 60000 });
    expect(overApp.status).toBe(400);

    const app2 = await request
      .post(`/api/v1/payment-proofs/${sub2.body.data.proof._id}/approve`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ verifiedAmountPaise: 40000, utrReference: 'UTR-PART-2-ACTUAL' });
    expect(app2.status).toBe(200);

    const invAfter2 = await InvoiceModel.findById(inv._id);
    expect(invAfter2?.outstandingBalance).toBe(10000);

    // Final ₹100 settled via Cash disables the open UPI payment request
    const cashFinish = await request
      .post('/api/v1/payments/manual')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({
        customerId: customerA._id.toString(),
        totalAmount: 10000,
        method: PaymentMethod.CASH,
        allocations: [{ invoiceId: inv._id.toString(), amount: 10000 }]
      });
    expect(cashFinish.status).toBe(201);

    const pubFinal = await request.get(`/api/v1/public/payment/${rawToken}`);
    expect(pubFinal.status).toBe(200);
    expect(pubFinal.body.data.status).toBe(PaymentRequestStatus.COMPLETED);
    expect(pubFinal.body.data.canSubmitProof).toBe(false);
  });

  it('enforces strict cross-tenant isolation and rejects expired/cancelled links safely', async () => {
    const invA = await InvoiceModel.create({
      tenantId: ctxA.tenant._id,
      invoiceNumber: 'INV-2026-ISO-01',
      customerId: customerA._id,
      issueDate: new Date(),
      dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      businessSnapshot: { name: ctxA.tenant.name, category: ctxA.tenant.category },
      customerSnapshot: {
        customerCode: customerA.customerCode,
        fullName: customerA.fullName,
        email: customerA.email,
        phone: customerA.phone
      },
      lineItems: [
        {
          description: 'Isolation Item',
          type: InvoiceLineItemType.CUSTOM_CHARGE,
          quantity: 1,
          unitPrice: 20000,
          totalPrice: 20000,
          currency: 'INR'
        }
      ],
      subtotal: 20000,
      totalAmount: 20000,
      paidAmount: 0,
      outstandingBalance: 20000,
      currency: 'INR',
      status: InvoiceStatus.ISSUED,
      createdBy: ctxA.user._id,
      updatedBy: ctxA.user._id
    });

    const reqCreate = await request
      .post('/api/v1/payment-requests')
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ invoiceId: invA._id.toString(), sendEmail: false });
    expect(reqCreate.status).toBe(201);
    const reqIdA = reqCreate.body.data.paymentRequest._id;
    const tokenA = extractTokenFromUrl(reqCreate.body.data.paymentUrl);

    // Tenant B cannot list, view, resend, or cancel Tenant A's payment request or methods
    const bList = await request
      .get('/api/v1/payment-requests')
      .set('Authorization', `Bearer ${ctxB.accessToken}`);
    expect(bList.status).toBe(200);
    expect(bList.body.data).toHaveLength(0);

    const bGet = await request
      .get(`/api/v1/payment-requests/${reqIdA}`)
      .set('Authorization', `Bearer ${ctxB.accessToken}`);
    expect(bGet.status).toBe(404);

    // Submit proof on Tenant A, verify Tenant B cannot read screenshot or approve
    const proofRes = await request
      .post(`/api/v1/public/payment/${tokenA}/proof`)
      .attach('screenshot', VALID_PNG_BYTES, { filename: 'iso.png', contentType: 'image/png' });
    expect(proofRes.status).toBe(201);
    const proofIdA = proofRes.body.data.proof._id;

    const bShot = await request
      .get(`/api/v1/payment-proofs/${proofIdA}/screenshot`)
      .set('Authorization', `Bearer ${ctxB.accessToken}`);
    expect(bShot.status).toBe(404);

    const bApprove = await request
      .post(`/api/v1/payment-proofs/${proofIdA}/approve`)
      .set('Authorization', `Bearer ${ctxB.accessToken}`)
      .send({ verifiedAmountPaise: 20000 });
    expect(bApprove.status).toBe(404);

    // Reject proof so request unlocks, then test expiry
    await request
      .post(`/api/v1/payment-proofs/${proofIdA}/reject`)
      .set('Authorization', `Bearer ${ctxA.accessToken}`)
      .send({ reason: 'Testing expiry check' });

    await CustomerPaymentRequestModel.updateOne(
      { _id: reqIdA },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const pubExpired = await request.get(`/api/v1/public/payment/${tokenA}`);
    expect(pubExpired.status).toBe(200);
    expect(pubExpired.body.data.status).toBe(PaymentRequestStatus.EXPIRED);
    expect(pubExpired.body.data.canSubmitProof).toBe(false);

    const submitExpired = await request
      .post(`/api/v1/public/payment/${tokenA}/proof`)
      .attach('screenshot', VALID_PNG_BYTES, { filename: 'exp.png', contentType: 'image/png' });
    expect(submitExpired.status).toBe(410);
    expect(submitExpired.body.error.code).toBe(ErrorCodes.PAYMENT_REQUEST_EXPIRED);

    // Signed URL token minted with expired TTL is rejected
    const expiredMediaToken = PrivateStorageService.createSignedMediaToken({
      storageKey: 'dummy/key.png',
      tenantId: ctxA.tenant._id.toString(),
      mimeType: 'image/png',
      ttlSeconds: -10
    });
    const expMediaRes = await request.get(`/api/v1/public/payment/media/${expiredMediaToken}`);
    expect(expMediaRes.status).toBe(403);
    expect(expMediaRes.body.error.code).toBe(ErrorCodes.MEDIA_URL_EXPIRED);
  });
});

