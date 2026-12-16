import { Types } from 'mongoose';
import { z } from 'zod';
import {
  CustomerPaymentRequestModel,
  ICustomerPaymentRequest
} from './customerPaymentRequest.model';
import { PaymentProofModel, IPaymentProof } from './paymentProof.model';
import { PaymentMethodModel, IPaymentMethodConfig } from './paymentMethod.model';
import { PaymentCounterModel } from './paymentCounter.model';
import { PaymentMethodService } from './paymentMethod.service';
import { PaymentService } from './payment.service';
import { InvoiceModel, IInvoice } from '../invoices/invoice.model';
import { CustomerModel } from '../customers/customer.model';
import { TenantModel } from '../tenants/tenant.model';
import { BranchModel } from '../branches/branch.model';
import { PaymentModel } from './payment.model';
import { PaymentReceiptModel } from './paymentReceipt.model';
import { NotificationService } from '../notifications/notification.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { EmailService } from '../../integrations/email/email.service';
import {
  renderPaymentApprovedEmail,
  renderPaymentRejectedEmail,
  renderPaymentRequestEmail,
  renderProofSubmittedEmail
} from '../../integrations/email/templates/manualPaymentTemplates';
import { PrivateStorageService, AllowedImageMime } from '../../shared/storage/privateStorage.service';
import { CryptoUtil } from '../../shared/utils/crypto';
import { AuditService } from '../../shared/audit/audit.service';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';
import { TenantRole } from '../../shared/enums/roles.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { InvoiceStatus } from '../../shared/enums/invoice.enum';
import {
  PaymentMethod,
  PaymentMethodQrMode,
  PaymentProofStatus,
  PaymentRequestStatus
} from '../../shared/enums/payment.enum';
import {
  AppError,
  ConflictError,
  NotFoundError,
  ValidationError
} from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import {
  buildUpiPaymentUri,
  formatPaiseToDisplayInr,
  sanitizePlainText
} from './upi.util';
import {
  approvePaymentProofSchema,
  createPaymentRequestSchema,
  listPaymentProofsQuerySchema,
  listPaymentRequestsQuerySchema,
  rejectPaymentProofSchema,
  resendPaymentRequestSchema,
  submitPublicProofBodySchema
} from './manualUpi.validation';

export type CreatePaymentRequestInput = z.infer<typeof createPaymentRequestSchema>;
export type ListPaymentRequestsQuery = z.infer<typeof listPaymentRequestsQuerySchema>;
export type ResendPaymentRequestInput = z.infer<typeof resendPaymentRequestSchema>;
export type ListPaymentProofsQuery = z.infer<typeof listPaymentProofsQuerySchema>;
export type ApprovePaymentProofInput = z.infer<typeof approvePaymentProofSchema>;
export type RejectPaymentProofInput = z.infer<typeof rejectPaymentProofSchema>;
export type SubmitPublicProofBody = z.infer<typeof submitPublicProofBodySchema>;

export class ManualUpiService {
  private static buildPublicPaymentUrl(rawToken: string): string {
    const base = env.FRONTEND_URL.replace(/\/+$/, '');
    return `${base}/pay/${rawToken}`;
  }

  private static summarizeInvoiceDescription(invoice: IInvoice): string {
    if (invoice.lineItems && invoice.lineItems.length > 0) {
      const first = invoice.lineItems[0].description;
      if (invoice.lineItems.length > 1) {
        return `${first} (+${invoice.lineItems.length - 1} more)`;
      }
      return first;
    }
    return `Invoice ${invoice.invoiceNumber}`;
  }

  private static formatDueDate(date: Date, timezone: string = 'Asia/Kolkata'): string {
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: timezone || 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      }).format(date);
    } catch {
      return date.toISOString().slice(0, 10);
    }
  }

  public static async generateRequestNumber(
    tenantId: string | Types.ObjectId,
    date: Date = new Date()
  ): Promise<string> {
    const tId = new Types.ObjectId(tenantId.toString());
    const period = date.getUTCFullYear().toString();

    let counter = null;
    let attempts = 0;
    while (!counter && attempts < 5) {
      attempts++;
      try {
        counter = await PaymentCounterModel.findOneAndUpdate(
          { tenantId: tId, period, type: 'PAYMENT_REQUEST' },
          { $inc: { seq: 1 } },
          {
            upsert: true,
            returnDocument: 'after',
            setDefaultsOnInsert: true
          }
        );
      } catch (err: any) {
        if (err.code === 11000 && attempts < 5) continue;
        throw err;
      }
    }

    if (!counter) {
      throw new ValidationError('Failed to generate sequential payment request number.');
    }

    return `PAYREQ-${period}-${counter.seq.toString().padStart(6, '0')}`;
  }

  private static async dispatchRequestEmail(params: {
    tenant: any;
    branchName?: string;
    customer: any;
    invoice: IInvoice;
    request: ICustomerPaymentRequest;
    paymentUrl: string;
    instructions?: string;
    isMembership?: boolean;
  }): Promise<{ sent: boolean; error?: string }> {
    const recipientEmail = params.customer?.email?.trim();
    if (!recipientEmail) {
      return { sent: false, error: 'Customer does not have an email address.' };
    }

    try {
      const rendered = renderPaymentRequestEmail({
        customerName: params.customer.fullName,
        businessName: params.tenant.name,
        branchName: params.branchName,
        description: params.request.description,
        amountFormatted: formatPaiseToDisplayInr(params.invoice.outstandingBalance),
        invoiceNumber: params.invoice.invoiceNumber,
        dueDateFormatted: this.formatDueDate(
          params.invoice.dueDate,
          params.tenant.address?.timezone
        ),
        paymentUrl: params.paymentUrl,
        instructions: params.instructions,
        isMembership: params.isMembership
      });

      const sendResult = await EmailService.send(
        {
          to: recipientEmail,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text
        },
        'MANUAL_UPI_PAYMENT_REQUEST'
      );

      await AuditService.log({
        actorType: 'SYSTEM',
        tenantId: params.tenant._id,
        action: sendResult.success
          ? 'PAYMENT_REQUEST_EMAIL_SENT'
          : 'PAYMENT_REQUEST_EMAIL_FAILED',
        resourceType: 'CustomerPaymentRequest',
        resourceId: params.request._id.toString(),
        metadata: {
          requestNumber: params.request.requestNumber,
          invoiceNumber: params.invoice.invoiceNumber,
          recipientEmail,
          success: sendResult.success
        }
      });

      return { sent: sendResult.success, error: sendResult.error };
    } catch (err: unknown) {
      logger.warn(
        { err, requestId: params.request._id.toString() },
        'Payment request email dispatch failed asynchronously'
      );
      return {
        sent: false,
        error: err instanceof Error ? err.message : 'Email dispatch error'
      };
    }
  }

  /**
   * Automatic hook invoked after membership assignment or custom charge invoice creation.
   * Non-blocking: only activates when the tenant/branch has an active UPI configuration and payable balance > 0.
   */
  public static async autoTriggerForInvoice(params: {
    tenantId: string | Types.ObjectId;
    branchId?: string | Types.ObjectId | null;
    invoiceId: string | Types.ObjectId;
    actorId: Types.ObjectId | 'SYSTEM';
    isMembership?: boolean;
  }): Promise<void> {
    try {
      const tId = new Types.ObjectId(params.tenantId.toString());
      const invId = new Types.ObjectId(params.invoiceId.toString());

      const invoice = await InvoiceModel.findOne({ _id: invId, tenantId: tId });
      if (
        !invoice ||
        invoice.status === InvoiceStatus.VOID ||
        invoice.status === InvoiceStatus.PAID ||
        invoice.outstandingBalance <= 0
      ) {
        return;
      }

      const customer = await CustomerModel.findOne({
        _id: invoice.customerId,
        tenantId: tId
      });
      if (!customer) return;

      const effectiveBranchId = params.branchId || customer.branchId || null;
      const activeMethod = await PaymentMethodService.resolveActiveMethodForBranch(
        tId,
        effectiveBranchId
      );
      if (!activeMethod) {
        // Tenant has not configured manual UPI yet; do not create incomplete requests automatically
        return;
      }

      await this.createOrReusePaymentRequest(tId, params.actorId, {
        invoiceId: invoice._id.toString(),
        branchId: effectiveBranchId?.toString(),
        sendEmail: Boolean(customer.email && customer.email.trim()),
        rotateIfActive: false,
        isMembership: params.isMembership,
        idempotencyKey: `AUTO_INV_${invoice._id.toString()}`
      });
    } catch (err) {
      logger.warn(
        { err, invoiceId: params.invoiceId.toString() },
        'Auto UPI payment request creation failed (non-blocking)'
      );
    }
  }

  /**
   * Creates or reuses an active payment request for a payable invoice.
   * Returns raw paymentUrl only when a new token is minted in memory (never persisted in DB).
   */
  public static async createOrReusePaymentRequest(
    tenantId: string | Types.ObjectId,
    actorId: Types.ObjectId | 'SYSTEM',
    input: CreatePaymentRequestInput & { isMembership?: boolean }
  ): Promise<{
    paymentRequest: ICustomerPaymentRequest;
    paymentUrl?: string;
    emailSent: boolean;
    reusedExisting: boolean;
  }> {
    const tId = new Types.ObjectId(tenantId.toString());

    if (input.idempotencyKey) {
      const existingByKey = await CustomerPaymentRequestModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existingByKey) {
        return {
          paymentRequest: existingByKey,
          emailSent: existingByKey.emailSendCount > 0,
          reusedExisting: true
        };
      }
    }

    const invoice = await InvoiceModel.findOne({
      _id: new Types.ObjectId(input.invoiceId),
      tenantId: tId
    });
    if (!invoice) {
      throw new NotFoundError('Invoice not found.', ErrorCodes.INVOICE_NOT_FOUND);
    }
    if (invoice.status === InvoiceStatus.VOID) {
      throw new ValidationError('Voided invoices cannot accept payments.');
    }
    if (invoice.status === InvoiceStatus.PAID || invoice.outstandingBalance <= 0) {
      throw new ConflictError(
        'Invoice is already fully paid.',
        ErrorCodes.INVOICE_ALREADY_FULLY_PAID
      );
    }

    const [tenant, customer] = await Promise.all([
      TenantModel.findById(tId),
      CustomerModel.findOne({ _id: invoice.customerId, tenantId: tId })
    ]);
    if (!tenant) {
      throw new NotFoundError('Business tenant not found.', ErrorCodes.TENANT_NOT_FOUND);
    }
    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    let branchId = customer.branchId || null;
    if (input.branchId) {
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(input.branchId),
        tenantId: tId
      });
      if (!branch) {
        throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      branchId = branch._id;
    }

    const activeMethod = await PaymentMethodService.resolveActiveMethodForBranch(tId, branchId);
    if (!activeMethod) {
      throw new ValidationError(
        'No active UPI payment method is configured. Please configure a UPI ID in Payment Methods first.'
      );
    }

    const branchDoc = branchId ? await BranchModel.findById(branchId).select('name') : null;
    const now = new Date();

    // Check if there is already an open non-expired request for this invoice
    const existingOpen = await CustomerPaymentRequestModel.findOne({
      tenantId: tId,
      invoiceId: invoice._id,
      status: {
        $in: [
          PaymentRequestStatus.CREATED,
          PaymentRequestStatus.SENT,
          PaymentRequestStatus.PROOF_SUBMITTED,
          PaymentRequestStatus.UNDER_REVIEW,
          PaymentRequestStatus.REJECTED,
          PaymentRequestStatus.APPROVED
        ]
      }
    }).sort({ createdAt: -1 });

    if (existingOpen) {
      if (existingOpen.expiresAt <= now) {
        existingOpen.status = PaymentRequestStatus.EXPIRED;
        await existingOpen.save();
      } else if (
        existingOpen.status === PaymentRequestStatus.PROOF_SUBMITTED ||
        existingOpen.status === PaymentRequestStatus.UNDER_REVIEW
      ) {
        throw new ConflictError(
          'A payment proof is already pending review for this invoice.',
          ErrorCodes.PAYMENT_REQUEST_LOCKED
        );
      } else {
        existingOpen.requestedAmountPaise = invoice.outstandingBalance;
        existingOpen.paymentMethodId = activeMethod._id;
        existingOpen.updatedBy = actorId;

        let rotatedUrl: string | undefined;
        let emailSent = false;

        if (input.rotateIfActive) {
          const rawToken = CryptoUtil.generatePublicToken();
          existingOpen.tokenHash = CryptoUtil.hashRefreshToken(rawToken);
          existingOpen.expiresAt = new Date(
            Date.now() + (input.expiresInHours ?? env.PAYMENT_LINK_EXPIRY_HOURS) * 3600 * 1000
          );
          if (existingOpen.status === PaymentRequestStatus.EXPIRED) {
            existingOpen.status = PaymentRequestStatus.CREATED;
          }
          rotatedUrl = this.buildPublicPaymentUrl(rawToken);

          if (input.sendEmail && customer.email?.trim()) {
            const mailRes = await this.dispatchRequestEmail({
              tenant,
              branchName: branchDoc?.name,
              customer,
              invoice,
              request: existingOpen,
              paymentUrl: rotatedUrl,
              instructions: activeMethod.instructions,
              isMembership: Boolean(input.isMembership || invoice.membershipId)
            });
            emailSent = mailRes.sent;
            if (mailRes.sent) {
              existingOpen.status = PaymentRequestStatus.SENT;
              existingOpen.sentAt = existingOpen.sentAt || new Date();
              existingOpen.lastEmailSentAt = new Date();
              existingOpen.emailSendCount += 1;
            }
          }
        }

        await existingOpen.save();

        return {
          paymentRequest: existingOpen,
          paymentUrl: rotatedUrl,
          emailSent,
          reusedExisting: true
        };
      }
    }

    const rawToken = CryptoUtil.generatePublicToken();
    const tokenHash = CryptoUtil.hashRefreshToken(rawToken);
    const requestNumber = await this.generateRequestNumber(tId, now);
    const expiresAt = new Date(
      now.getTime() + (input.expiresInHours ?? env.PAYMENT_LINK_EXPIRY_HOURS) * 3600 * 1000
    );

    let created: ICustomerPaymentRequest;
    try {
      created = await CustomerPaymentRequestModel.create({
        tenantId: tId,
        customerId: customer._id,
        branchId,
        invoiceId: invoice._id,
        paymentMethodId: activeMethod._id,
        requestNumber,
        tokenHash,
        requestedAmountPaise: invoice.outstandingBalance,
        outstandingAmountAtCreationPaise: invoice.outstandingBalance,
        description: this.summarizeInvoiceDescription(invoice),
        status: PaymentRequestStatus.CREATED,
        expiresAt,
        emailSendCount: 0,
        idempotencyKey: input.idempotencyKey,
        createdBy: actorId,
        updatedBy: actorId
      });
    } catch (err: any) {
      if (err?.code === 11000 && input.idempotencyKey) {
        const existingByKey = await CustomerPaymentRequestModel.findOne({
          tenantId: tId,
          idempotencyKey: input.idempotencyKey
        });
        if (existingByKey) {
          return {
            paymentRequest: existingByKey,
            emailSent: existingByKey.emailSendCount > 0,
            reusedExisting: true
          };
        }
      }
      throw err;
    }

    const paymentUrl = this.buildPublicPaymentUrl(rawToken);
    let emailSent = false;

    await AuditService.log({
      actorId: actorId === 'SYSTEM' ? undefined : actorId,
      actorType: actorId === 'SYSTEM' ? 'SYSTEM' : 'USER',
      tenantId: tId,
      action: 'PAYMENT_REQUEST_CREATED',
      resourceType: 'CustomerPaymentRequest',
      resourceId: created._id.toString(),
      metadata: {
        requestNumber: created.requestNumber,
        invoiceId: invoice._id.toString(),
        invoiceNumber: invoice.invoiceNumber,
        customerId: customer._id.toString(),
        requestedAmountPaise: created.requestedAmountPaise
      }
    });

    if (input.sendEmail && customer.email?.trim()) {
      const mailRes = await this.dispatchRequestEmail({
        tenant,
        branchName: branchDoc?.name,
        customer,
        invoice,
        request: created,
        paymentUrl,
        instructions: activeMethod.instructions,
        isMembership: Boolean(input.isMembership || invoice.membershipId)
      });
      emailSent = mailRes.sent;
      if (mailRes.sent) {
        created.status = PaymentRequestStatus.SENT;
        created.sentAt = new Date();
        created.lastEmailSentAt = new Date();
        created.emailSendCount = 1;
        await created.save();
      }
    }

    return {
      paymentRequest: created,
      paymentUrl,
      emailSent,
      reusedExisting: false
    };
  }

  public static async listPaymentRequests(
    tenantId: string | Types.ObjectId,
    query: ListPaymentRequestsQuery
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (query.customerId) filter.customerId = new Types.ObjectId(query.customerId);
    if (query.invoiceId) filter.invoiceId = new Types.ObjectId(query.invoiceId);
    if (query.branchId) filter.branchId = new Types.ObjectId(query.branchId);
    if (query.status) filter.status = query.status;

    const skip = (query.page - 1) * query.limit;
    const [requests, total] = await Promise.all([
      CustomerPaymentRequestModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'customerCode fullName email phone')
        .populate('branchId', 'name')
        .populate(
          'invoiceId',
          'invoiceNumber totalAmount paidAmount outstandingBalance status dueDate'
        ),
      CustomerPaymentRequestModel.countDocuments(filter)
    ]);

    return {
      data: requests,
      pagination: {
        total,
        page: query.page,
        pageSize: query.limit,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  public static async getPaymentRequestById(
    tenantId: string | Types.ObjectId,
    requestId: string
  ) {
    if (!Types.ObjectId.isValid(requestId)) {
      throw new ValidationError('Invalid payment request ID.');
    }
    const reqDoc = await CustomerPaymentRequestModel.findOne({
      _id: new Types.ObjectId(requestId),
      tenantId: new Types.ObjectId(tenantId.toString())
    })
      .populate('customerId', 'customerCode fullName email phone')
      .populate('branchId', 'name')
      .populate(
        'invoiceId',
        'invoiceNumber totalAmount paidAmount outstandingBalance status dueDate'
      );

    if (!reqDoc) {
      throw new NotFoundError('Payment request not found.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    const proofs = await PaymentProofModel.find({
      tenantId: new Types.ObjectId(tenantId.toString()),
      paymentRequestId: reqDoc._id
    })
      .sort({ submittedAt: -1 })
      .populate('reviewedBy', 'name email');

    return {
      paymentRequest: reqDoc,
      proofs: proofs.map((p) => this.serializeProof(p))
    };
  }

  public static async resendPaymentRequest(
    tenantId: string | Types.ObjectId,
    requestId: string,
    userId: Types.ObjectId,
    input: ResendPaymentRequestInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(requestId)) {
      throw new ValidationError('Invalid payment request ID.');
    }

    const reqDoc = await CustomerPaymentRequestModel.findOne({
      _id: new Types.ObjectId(requestId),
      tenantId: tId
    });
    if (!reqDoc) {
      throw new NotFoundError('Payment request not found.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    if (
      reqDoc.status === PaymentRequestStatus.CANCELLED ||
      reqDoc.status === PaymentRequestStatus.COMPLETED
    ) {
      throw new ConflictError(
        `Cannot resend a payment request that is ${reqDoc.status}.`,
        reqDoc.status === PaymentRequestStatus.COMPLETED
          ? ErrorCodes.PAYMENT_REQUEST_COMPLETED
          : ErrorCodes.PAYMENT_REQUEST_CANCELLED
      );
    }

    if (
      reqDoc.status === PaymentRequestStatus.PROOF_SUBMITTED ||
      reqDoc.status === PaymentRequestStatus.UNDER_REVIEW
    ) {
      throw new ConflictError(
        'Cannot rotate or resend while a submitted payment proof is pending verification.',
        ErrorCodes.PAYMENT_REQUEST_LOCKED
      );
    }

    const [invoice, customer, tenant] = await Promise.all([
      InvoiceModel.findOne({ _id: reqDoc.invoiceId, tenantId: tId }),
      CustomerModel.findOne({ _id: reqDoc.customerId, tenantId: tId }),
      TenantModel.findById(tId)
    ]);

    if (!invoice || invoice.status === InvoiceStatus.VOID) {
      throw new ValidationError('Associated invoice is no longer valid.');
    }
    if (invoice.status === InvoiceStatus.PAID || invoice.outstandingBalance <= 0) {
      reqDoc.status = PaymentRequestStatus.COMPLETED;
      reqDoc.completedAt = new Date();
      await reqDoc.save();
      throw new ConflictError('Invoice is already paid.', ErrorCodes.INVOICE_ALREADY_FULLY_PAID);
    }
    if (!customer || !tenant) {
      throw new NotFoundError('Customer or business not found.');
    }

    const activeMethod = await PaymentMethodService.resolveActiveMethodForBranch(
      tId,
      reqDoc.branchId || customer.branchId
    );
    if (!activeMethod) {
      throw new ValidationError('No active UPI payment method configured for this business/branch.');
    }

    // Rotate secure token so we never persist raw token in DB while always producing a valid URL
    const rawToken = CryptoUtil.generatePublicToken();
    reqDoc.tokenHash = CryptoUtil.hashRefreshToken(rawToken);
    reqDoc.requestedAmountPaise = invoice.outstandingBalance;
    reqDoc.paymentMethodId = activeMethod._id;
    reqDoc.expiresAt = new Date(Date.now() + env.PAYMENT_LINK_EXPIRY_HOURS * 3600 * 1000);
    if (reqDoc.status === PaymentRequestStatus.EXPIRED) {
      reqDoc.status = PaymentRequestStatus.CREATED;
    }
    reqDoc.updatedBy = userId;

    const paymentUrl = this.buildPublicPaymentUrl(rawToken);
    const branchDoc = reqDoc.branchId
      ? await BranchModel.findById(reqDoc.branchId).select('name')
      : null;

    let emailSent = false;
    if (input.sendEmail) {
      const mailRes = await this.dispatchRequestEmail({
        tenant,
        branchName: branchDoc?.name,
        customer,
        invoice,
        request: reqDoc,
        paymentUrl,
        instructions: activeMethod.instructions,
        isMembership: Boolean(invoice.membershipId)
      });
      emailSent = mailRes.sent;
      if (mailRes.sent) {
        reqDoc.status = PaymentRequestStatus.SENT;
        reqDoc.sentAt = reqDoc.sentAt || new Date();
        reqDoc.lastEmailSentAt = new Date();
        reqDoc.emailSendCount += 1;
      }
    }

    await reqDoc.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_REQUEST_RESENT',
      resourceType: 'CustomerPaymentRequest',
      resourceId: reqDoc._id.toString(),
      metadata: {
        requestNumber: reqDoc.requestNumber,
        invoiceNumber: invoice.invoiceNumber,
        emailSent
      }
    });

    return {
      paymentRequest: reqDoc,
      paymentUrl,
      emailSent
    };
  }

  public static async cancelPaymentRequest(
    tenantId: string | Types.ObjectId,
    requestId: string,
    userId: Types.ObjectId,
    reason: string = 'Cancelled by staff'
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(requestId)) {
      throw new ValidationError('Invalid payment request ID.');
    }

    const reqDoc = await CustomerPaymentRequestModel.findOne({
      _id: new Types.ObjectId(requestId),
      tenantId: tId
    });
    if (!reqDoc) {
      throw new NotFoundError('Payment request not found.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }
    if (reqDoc.status === PaymentRequestStatus.COMPLETED) {
      throw new ConflictError(
        'Completed payment requests cannot be cancelled.',
        ErrorCodes.PAYMENT_REQUEST_COMPLETED
      );
    }

    reqDoc.status = PaymentRequestStatus.CANCELLED;
    reqDoc.revokedAt = new Date();
    reqDoc.revocationReason = sanitizePlainText(reason, 300) || 'Cancelled by staff';
    reqDoc.updatedBy = userId;
    await reqDoc.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_REQUEST_CANCELLED',
      resourceType: 'CustomerPaymentRequest',
      resourceId: reqDoc._id.toString(),
      metadata: {
        requestNumber: reqDoc.requestNumber,
        reason: reqDoc.revocationReason
      }
    });

    return reqDoc;
  }

  public static serializeProof(proof: IPaymentProof) {
    const obj = proof.toJSON() as Record<string, any>;
    const signedScreenshotUrl = PrivateStorageService.buildSignedMediaUrl({
      storageKey: proof.screenshotStorageKey,
      tenantId: proof.tenantId.toString(),
      mimeType: proof.screenshotMimeType as AllowedImageMime
    });

    return {
      ...obj,
      signedScreenshotUrl
    };
  }

  /**
   * Public token lookup: returns business, branch, invoice summary, UPI QR URI,
   * static QR signed URL (if uploaded), and current payment request lifecycle state.
   * Never exposes internal database secrets or raw tokens.
   */
  public static async getPublicPaymentDetails(rawToken: string) {
    if (!rawToken || typeof rawToken !== 'string' || rawToken.trim().length < 20) {
      throw new AppError(400, 'Invalid payment link token.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    const tokenHash = CryptoUtil.hashRefreshToken(rawToken.trim());
    const reqDoc = await CustomerPaymentRequestModel.findOne({ tokenHash });
    if (!reqDoc) {
      throw new NotFoundError(
        'This payment link could not be found or has been replaced.',
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND
      );
    }

    const [tenant, branch, customer, invoice, latestProof] = await Promise.all([
      TenantModel.findById(reqDoc.tenantId),
      reqDoc.branchId ? BranchModel.findById(reqDoc.branchId) : Promise.resolve(null),
      CustomerModel.findOne({ _id: reqDoc.customerId, tenantId: reqDoc.tenantId }),
      InvoiceModel.findOne({ _id: reqDoc.invoiceId, tenantId: reqDoc.tenantId }),
      PaymentProofModel.findOne({
        tenantId: reqDoc.tenantId,
        paymentRequestId: reqDoc._id
      }).sort({ submittedAt: -1 })
    ]);

    if (!tenant || tenant.status !== TenantStatus.ACTIVE) {
      throw new AppError(
        403,
        'This business account is currently unavailable for payments.',
        ErrorCodes.TENANT_SUSPENDED
      );
    }

    if (!customer || !invoice) {
      throw new NotFoundError('Associated payment details were not found.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    // Reconcile lifecycle status from authoritative invoice & expiry state
    const now = new Date();
    if (invoice.status === InvoiceStatus.VOID) {
      if (reqDoc.status !== PaymentRequestStatus.CANCELLED) {
        reqDoc.status = PaymentRequestStatus.CANCELLED;
        reqDoc.revokedAt = now;
        reqDoc.revocationReason = 'Invoice has been voided.';
        await reqDoc.save();
      }
    } else if (invoice.status === InvoiceStatus.PAID || invoice.outstandingBalance <= 0) {
      if (
        reqDoc.status !== PaymentRequestStatus.COMPLETED &&
        reqDoc.status !== PaymentRequestStatus.CANCELLED
      ) {
        reqDoc.status = PaymentRequestStatus.COMPLETED;
        reqDoc.completedAt = reqDoc.completedAt || now;
        await reqDoc.save();
      }
    } else if (
      reqDoc.expiresAt <= now &&
      reqDoc.status !== PaymentRequestStatus.COMPLETED &&
      reqDoc.status !== PaymentRequestStatus.CANCELLED &&
      reqDoc.status !== PaymentRequestStatus.PROOF_SUBMITTED &&
      reqDoc.status !== PaymentRequestStatus.UNDER_REVIEW
    ) {
      reqDoc.status = PaymentRequestStatus.EXPIRED;
      await reqDoc.save();
    } else if (invoice.outstandingBalance !== reqDoc.requestedAmountPaise) {
      reqDoc.requestedAmountPaise = invoice.outstandingBalance;
      await reqDoc.save();
    }

    const activeProofPending =
      latestProof &&
      (latestProof.status === PaymentProofStatus.PENDING_REVIEW ||
        latestProof.status === PaymentProofStatus.UNDER_REVIEW);

    const isPayableState =
      invoice.status !== InvoiceStatus.VOID &&
      invoice.status !== InvoiceStatus.PAID &&
      invoice.outstandingBalance > 0 &&
      !activeProofPending &&
      reqDoc.status !== PaymentRequestStatus.EXPIRED &&
      reqDoc.status !== PaymentRequestStatus.CANCELLED &&
      reqDoc.status !== PaymentRequestStatus.COMPLETED;

    // Resolve branch-specific UPI config with safe tenant-default fallback
    let methodConfig: IPaymentMethodConfig | null = null;
    if (reqDoc.paymentMethodId) {
      methodConfig = await PaymentMethodModel.findOne({
        _id: reqDoc.paymentMethodId,
        tenantId: reqDoc.tenantId,
        isActive: true
      });
    }
    if (!methodConfig) {
      methodConfig = await PaymentMethodService.resolveActiveMethodForBranch(
        reqDoc.tenantId,
        reqDoc.branchId || customer.branchId
      );
    }

    const payableAmountPaise = Math.max(0, invoice.outstandingBalance);
    const upiUri =
      isPayableState && methodConfig
        ? buildUpiPaymentUri({
            upiId: methodConfig.upiId,
            payeeName: methodConfig.displayName || methodConfig.businessName || tenant.name,
            amountPaise: payableAmountPaise,
            transactionNote: `${invoice.invoiceNumber} ${reqDoc.requestNumber}`,
            transactionRef: reqDoc.requestNumber
          })
        : null;

    const staticQrSignedUrl =
      methodConfig?.qrConfiguration?.staticQrStorageKey &&
      methodConfig?.qrConfiguration?.staticQrMimeType
        ? PrivateStorageService.buildSignedMediaUrl({
            storageKey: methodConfig.qrConfiguration.staticQrStorageKey,
            tenantId: reqDoc.tenantId.toString(),
            mimeType: methodConfig.qrConfiguration.staticQrMimeType as AllowedImageMime
          })
        : undefined;

    const latestSignedScreenshotUrl =
      latestProof && latestProof.screenshotStorageKey
        ? PrivateStorageService.buildSignedMediaUrl({
            storageKey: latestProof.screenshotStorageKey,
            tenantId: reqDoc.tenantId.toString(),
            mimeType: latestProof.screenshotMimeType as AllowedImageMime
          })
        : undefined;

    // Check receipt summary if any approved proof exists
    let receiptSummary: { receiptNumber: string; paymentNumber: string } | undefined;
    if (reqDoc.status === PaymentRequestStatus.COMPLETED || invoice.paidAmount > 0) {
      const lastApproved = await PaymentProofModel.findOne({
        tenantId: reqDoc.tenantId,
        paymentRequestId: reqDoc._id,
        status: PaymentProofStatus.APPROVED
      }).sort({ reviewedAt: -1 });
      if (lastApproved?.receiptId && lastApproved?.paymentId) {
        const [rec, pay] = await Promise.all([
          PaymentReceiptModel.findById(lastApproved.receiptId).select('receiptNumber'),
          PaymentModel.findById(lastApproved.paymentId).select('paymentNumber')
        ]);
        if (rec && pay) {
          receiptSummary = {
            receiptNumber: rec.receiptNumber,
            paymentNumber: pay.paymentNumber
          };
        }
      }
    }

    return {
      requestNumber: reqDoc.requestNumber,
      status: reqDoc.status,
      canSubmitProof: isPayableState,
      expiresAt: reqDoc.expiresAt,
      completedAt: reqDoc.completedAt,
      revocationReason: reqDoc.revocationReason,
      business: {
        name: methodConfig?.businessName || tenant.name,
        category: tenant.category,
        logoUrl: tenant.logoUrl,
        branchName: branch?.name || undefined
      },
      customer: {
        fullName: customer.fullName,
        customerCode: customer.customerCode
      },
      invoice: {
        invoiceNumber: invoice.invoiceNumber,
        description: reqDoc.description,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        totalAmountPaise: invoice.totalAmount,
        paidAmountPaise: invoice.paidAmount,
        outstandingBalancePaise: invoice.outstandingBalance,
        status: invoice.status
      },
      paymentMethod: methodConfig
        ? {
            upiId: methodConfig.upiId,
            displayName: methodConfig.displayName,
            businessName: methodConfig.businessName,
            qrMode: methodConfig.qrConfiguration?.mode || PaymentMethodQrMode.DYNAMIC,
            staticQrSignedUrl,
            upiUri,
            instructions: methodConfig.instructions
          }
        : null,
      latestProof: latestProof
        ? {
            id: latestProof._id.toString(),
            status: latestProof.status,
            submittedAmountPaise: latestProof.submittedAmountPaise,
            approvedAmountPaise: latestProof.approvedAmountPaise,
            utrReference: latestProof.utrReference,
            rejectionReason: latestProof.rejectionReason,
            submittedAt: latestProof.submittedAt,
            reviewedAt: latestProof.reviewedAt,
            signedScreenshotUrl: latestSignedScreenshotUrl
          }
        : null,
      receiptSummary
    };
  }

  /**
   * Customer public proof upload & submission (works both on initial submit and resubmit after rejection).
   * Uploading a screenshot creates a PENDING_REVIEW proof ONLY — never modifies invoice paidAmount.
   */
  public static async submitPublicProof(params: {
    rawToken: string;
    expectedResubmitProofId?: string;
    body: SubmitPublicProofBody;
    file: { buffer: Buffer; mimetype: string };
    meta?: { ipAddress?: string; userAgent?: string };
  }) {
    if (!params.rawToken || params.rawToken.trim().length < 20) {
      throw new AppError(400, 'Invalid payment link token.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    const tokenHash = CryptoUtil.hashRefreshToken(params.rawToken.trim());
    const reqDoc = await CustomerPaymentRequestModel.findOne({ tokenHash });
    if (!reqDoc) {
      throw new NotFoundError(
        'Payment link not found or no longer active.',
        ErrorCodes.PAYMENT_REQUEST_NOT_FOUND
      );
    }

    // Idempotency replay guard
    if (params.body.idempotencyKey) {
      const existingProof = await PaymentProofModel.findOne({
        tenantId: reqDoc.tenantId,
        idempotencyKey: params.body.idempotencyKey
      });
      if (existingProof) {
        if (existingProof.paymentRequestId.toString() !== reqDoc._id.toString()) {
          throw new ConflictError('Idempotency key conflict.', ErrorCodes.IDEMPOTENCY_CONFLICT);
        }
        return {
          proof: this.serializeProof(existingProof),
          isIdempotentReplay: true
        };
      }
    }

    const [tenant, customer, invoice] = await Promise.all([
      TenantModel.findById(reqDoc.tenantId),
      CustomerModel.findOne({ _id: reqDoc.customerId, tenantId: reqDoc.tenantId }),
      InvoiceModel.findOne({ _id: reqDoc.invoiceId, tenantId: reqDoc.tenantId })
    ]);

    if (!tenant || tenant.status !== TenantStatus.ACTIVE) {
      throw new AppError(403, 'Business is currently suspended.', ErrorCodes.TENANT_SUSPENDED);
    }
    if (!customer || !invoice) {
      throw new NotFoundError('Invoice or customer not found.', ErrorCodes.PAYMENT_REQUEST_NOT_FOUND);
    }

    if (invoice.status === InvoiceStatus.VOID) {
      throw new ConflictError('This invoice has been voided.', ErrorCodes.PAYMENT_REQUEST_CANCELLED);
    }
    if (invoice.status === InvoiceStatus.PAID || invoice.outstandingBalance <= 0) {
      reqDoc.status = PaymentRequestStatus.COMPLETED;
      reqDoc.completedAt = reqDoc.completedAt || new Date();
      await reqDoc.save();
      throw new ConflictError(
        'This invoice is already paid in full.',
        ErrorCodes.PAYMENT_REQUEST_COMPLETED
      );
    }

    if (reqDoc.status === PaymentRequestStatus.CANCELLED) {
      throw new ConflictError('This payment link has been cancelled.', ErrorCodes.PAYMENT_REQUEST_CANCELLED);
    }
    if (reqDoc.status === PaymentRequestStatus.COMPLETED) {
      throw new ConflictError(
        'This payment request has already been completed.',
        ErrorCodes.PAYMENT_REQUEST_COMPLETED
      );
    }
    if (reqDoc.expiresAt <= new Date() || reqDoc.status === PaymentRequestStatus.EXPIRED) {
      reqDoc.status = PaymentRequestStatus.EXPIRED;
      await reqDoc.save();
      throw new AppError(410, 'This payment link has expired.', ErrorCodes.PAYMENT_REQUEST_EXPIRED);
    }

    // Validate explicit resubmit target if called on /proof/:proofId/resubmit
    let resubmittedFromProofId: Types.ObjectId | undefined;
    if (params.expectedResubmitProofId) {
      if (!Types.ObjectId.isValid(params.expectedResubmitProofId)) {
        throw new ValidationError('Invalid proof ID for resubmission.');
      }
      const prevProof = await PaymentProofModel.findOne({
        _id: new Types.ObjectId(params.expectedResubmitProofId),
        tenantId: reqDoc.tenantId,
        paymentRequestId: reqDoc._id
      });
      if (!prevProof) {
        throw new NotFoundError('Previous proof not found for this payment request.', ErrorCodes.PAYMENT_PROOF_NOT_FOUND);
      }
      if (prevProof.status !== PaymentProofStatus.REJECTED) {
        throw new ConflictError(
          'Only rejected payment proofs can be resubmitted.',
          ErrorCodes.PAYMENT_REQUEST_LOCKED
        );
      }
      resubmittedFromProofId = prevProof._id;
    }

    // Check active pending proof before persisting image
    const activePending = await PaymentProofModel.findOne({
      tenantId: reqDoc.tenantId,
      paymentRequestId: reqDoc._id,
      status: { $in: [PaymentProofStatus.PENDING_REVIEW, PaymentProofStatus.UNDER_REVIEW] }
    });
    if (activePending) {
      throw new ConflictError(
        'A payment proof is already submitted and awaiting verification.',
        ErrorCodes.PAYMENT_REQUEST_LOCKED
      );
    }

    const expectedAmountPaise = invoice.outstandingBalance;
    const submittedAmountPaise = params.body.submittedAmountPaise ?? expectedAmountPaise;
    if (!Number.isInteger(submittedAmountPaise) || submittedAmountPaise <= 0) {
      throw new ValidationError(
        'Submitted payment amount must be a positive integer in paise.',
        ErrorCodes.PAYMENT_AMOUNT_INVALID
      );
    }
    if (submittedAmountPaise > expectedAmountPaise) {
      throw new ValidationError(
        `Submitted amount exceeds the remaining invoice balance of ${formatPaiseToDisplayInr(expectedAmountPaise)}.`,
        ErrorCodes.PAYMENT_ALLOCATION_EXCEEDS_INVOICE
      );
    }

    const stored = await PrivateStorageService.saveImage({
      tenantId: reqDoc.tenantId.toString(),
      category: 'payment-proofs',
      buffer: params.file.buffer,
      declaredMime: params.file.mimetype
    });

    const sanitizedUtr = params.body.utrReference
      ? sanitizePlainText(params.body.utrReference, 100)
      : undefined;
    const sanitizedNote = params.body.customerNote
      ? sanitizePlainText(params.body.customerNote, 400)
      : undefined;

    let createdProof: IPaymentProof;
    try {
      createdProof = await PaymentProofModel.create({
        tenantId: reqDoc.tenantId,
        paymentRequestId: reqDoc._id,
        customerId: customer._id,
        invoiceId: invoice._id,
        branchId: reqDoc.branchId,
        paymentMethodId: reqDoc.paymentMethodId,
        screenshotStorageKey: stored.storageKey,
        screenshotMimeType: stored.mimeType,
        screenshotSizeBytes: stored.sizeBytes,
        expectedAmountPaise,
        submittedAmountPaise,
        utrReference: sanitizedUtr || undefined,
        customerNote: sanitizedNote || undefined,
        status: PaymentProofStatus.PENDING_REVIEW,
        resubmittedFromProofId,
        idempotencyKey: params.body.idempotencyKey,
        submittedAt: new Date(),
        submissionMeta: params.meta
      });
    } catch (err: any) {
      await PrivateStorageService.deleteFileQuietly(stored.storageKey);
      if (err?.code === 11000) {
        if (params.body.idempotencyKey) {
          const replay = await PaymentProofModel.findOne({
            tenantId: reqDoc.tenantId,
            idempotencyKey: params.body.idempotencyKey
          });
          if (replay) {
            return {
              proof: this.serializeProof(replay),
              isIdempotentReplay: true
            };
          }
        }
        throw new ConflictError(
          'A payment proof is already pending verification for this payment request.',
          ErrorCodes.PAYMENT_REQUEST_LOCKED
        );
      }
      throw err;
    }

    reqDoc.status = PaymentRequestStatus.PROOF_SUBMITTED;
    reqDoc.submittedAt = createdProof.submittedAt;
    reqDoc.updatedBy = 'SYSTEM';
    await reqDoc.save();

    await AuditService.log({
      actorType: 'ANONYMOUS',
      tenantId: reqDoc.tenantId,
      action: resubmittedFromProofId ? 'PAYMENT_PROOF_RESUBMITTED' : 'PAYMENT_PROOF_SUBMITTED',
      resourceType: 'PaymentProof',
      resourceId: createdProof._id.toString(),
      ipAddress: params.meta?.ipAddress,
      userAgent: params.meta?.userAgent,
      metadata: {
        requestNumber: reqDoc.requestNumber,
        invoiceNumber: invoice.invoiceNumber,
        submittedAmountPaise,
        utrReference: sanitizedUtr
      }
    });

    // Notify authorized staff & email customer confirmation asynchronously
    const amountStr = formatPaiseToDisplayInr(submittedAmountPaise);
    void NotificationService.trigger({
      tenantId: reqDoc.tenantId,
      branchId: reqDoc.branchId,
      category: NotificationCategory.PAYMENT,
      eventType: 'PAYMENT_PROOF_SUBMITTED',
      priority: NotificationPriority.HIGH,
      title: `UPI Payment Proof Pending: ${amountStr}`,
      message: `${customer.fullName} submitted a payment screenshot (${amountStr}) for Invoice ${invoice.invoiceNumber}. Review required.`,
      actionUrl: '/payments/pending-verification',
      entityType: 'PaymentProof',
      entityId: createdProof._id.toString(),
      idempotencyKey: `proof_sub_staff_${createdProof._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [
          TenantRole.OWNER,
          TenantRole.ADMIN,
          TenantRole.MANAGER,
          TenantRole.ACCOUNTANT,
          TenantRole.RECEPTIONIST
        ]
      }
    });

    if (customer.email?.trim()) {
      const rendered = renderProofSubmittedEmail({
        customerName: customer.fullName,
        businessName: tenant.name,
        invoiceNumber: invoice.invoiceNumber,
        submittedAmountFormatted: amountStr,
        utrReference: sanitizedUtr
      });
      void EmailService.send(
        {
          to: customer.email.trim(),
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text
        },
        'MANUAL_UPI_PROOF_SUBMITTED'
      ).catch((mailErr) => {
        logger.warn({ err: mailErr }, 'Proof submitted email dispatch failed');
      });
    }

    return {
      proof: this.serializeProof(createdProof),
      isIdempotentReplay: false
    };
  }

  public static async listPaymentProofs(
    tenantId: string | Types.ObjectId,
    query: ListPaymentProofsQuery
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, unknown> = { tenantId: tId };

    if (query.status) filter.status = query.status;
    if (query.customerId) filter.customerId = new Types.ObjectId(query.customerId);
    if (query.invoiceId) filter.invoiceId = new Types.ObjectId(query.invoiceId);
    if (query.branchId) filter.branchId = new Types.ObjectId(query.branchId);
    if (query.search) {
      const regex = new RegExp(query.search.trim(), 'i');
      filter.$or = [{ utrReference: regex }, { customerNote: regex }];
    }

    const skip = (query.page - 1) * query.limit;
    const [proofs, total, pendingCount, underReviewCount] = await Promise.all([
      PaymentProofModel.find(filter)
        .sort({ submittedAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'customerCode fullName email phone')
        .populate('branchId', 'name')
        .populate(
          'invoiceId',
          'invoiceNumber totalAmount paidAmount outstandingBalance status lineItems'
        )
        .populate('paymentRequestId', 'requestNumber status requestedAmountPaise description')
        .populate('reviewedBy', 'name email'),
      PaymentProofModel.countDocuments(filter),
      PaymentProofModel.countDocuments({ tenantId: tId, status: PaymentProofStatus.PENDING_REVIEW }),
      PaymentProofModel.countDocuments({ tenantId: tId, status: PaymentProofStatus.UNDER_REVIEW })
    ]);

    return {
      data: proofs.map((p) => this.serializeProof(p)),
      summary: {
        pendingReviewCount: pendingCount,
        underReviewCount
      },
      pagination: {
        total,
        page: query.page,
        pageSize: query.limit,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  public static async getPaymentProofById(
    tenantId: string | Types.ObjectId,
    proofId: string
  ) {
    if (!Types.ObjectId.isValid(proofId)) {
      throw new ValidationError('Invalid payment proof ID.');
    }
    const proof = await PaymentProofModel.findOne({
      _id: new Types.ObjectId(proofId),
      tenantId: new Types.ObjectId(tenantId.toString())
    })
      .populate('customerId', 'customerCode fullName email phone')
      .populate('branchId', 'name')
      .populate(
        'invoiceId',
        'invoiceNumber totalAmount paidAmount outstandingBalance status dueDate lineItems'
      )
      .populate('paymentRequestId', 'requestNumber status requestedAmountPaise description expiresAt')
      .populate('reviewedBy', 'name email')
      .populate('paymentId', 'paymentNumber receiptNumber totalAmount method status paymentDate')
      .populate('receiptId', 'receiptNumber status issuedAt');

    if (!proof) {
      throw new NotFoundError('Payment proof not found.', ErrorCodes.PAYMENT_PROOF_NOT_FOUND);
    }

    return proof;
  }

  public static async markUnderReview(
    tenantId: string | Types.ObjectId,
    proofId: string,
    userId: Types.ObjectId,
    notes?: string
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(proofId)) {
      throw new ValidationError('Invalid payment proof ID.');
    }

    const updated = await PaymentProofModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(proofId),
        tenantId: tId,
        status: { $in: [PaymentProofStatus.PENDING_REVIEW, PaymentProofStatus.UNDER_REVIEW] }
      },
      {
        $set: {
          status: PaymentProofStatus.UNDER_REVIEW,
          reviewedBy: userId,
          reviewedAt: new Date(),
          ...(notes ? { customerNote: sanitizePlainText(notes, 400) } : {})
        }
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      const existing = await PaymentProofModel.findOne({
        _id: new Types.ObjectId(proofId),
        tenantId: tId
      });
      if (!existing) {
        throw new NotFoundError('Payment proof not found.', ErrorCodes.PAYMENT_PROOF_NOT_FOUND);
      }
      throw new ConflictError(
        `Proof has already been ${existing.status.toLowerCase()}.`,
        ErrorCodes.PAYMENT_PROOF_ALREADY_REVIEWED
      );
    }

    await CustomerPaymentRequestModel.updateOne(
      { _id: updated.paymentRequestId, tenantId: tId },
      { $set: { status: PaymentRequestStatus.UNDER_REVIEW, updatedBy: userId } }
    );

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_PROOF_UNDER_REVIEW',
      resourceType: 'PaymentProof',
      resourceId: updated._id.toString(),
      metadata: {
        paymentRequestId: updated.paymentRequestId.toString()
      }
    });

    const full = await this.getPaymentProofById(tId, updated._id.toString());
    return this.serializeProof(full);
  }

  /**
   * Concurrency-safe staff verification & approval.
   * Atomically claims the proof first so parallel approve/reject calls cannot double-credit the invoice.
   */
  public static async approveProof(
    tenantId: string | Types.ObjectId,
    proofId: string,
    userId: Types.ObjectId,
    input: ApprovePaymentProofInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(proofId)) {
      throw new ValidationError('Invalid payment proof ID.');
    }
    const pId = new Types.ObjectId(proofId);

    if (!Number.isInteger(input.verifiedAmountPaise) || input.verifiedAmountPaise <= 0) {
      throw new ValidationError(
        'Verified amount must be a positive integer in paise.',
        ErrorCodes.PAYMENT_AMOUNT_INVALID
      );
    }

    // Check existing proof first for clean idempotent replay or fast validation
    const preCheck = await PaymentProofModel.findOne({ _id: pId, tenantId: tId });
    if (!preCheck) {
      throw new NotFoundError('Payment proof not found.', ErrorCodes.PAYMENT_PROOF_NOT_FOUND);
    }

    if (
      preCheck.status === PaymentProofStatus.APPROVED &&
      input.idempotencyKey &&
      preCheck.approvedAmountPaise === input.verifiedAmountPaise
    ) {
      const full = await this.getPaymentProofById(tId, pId.toString());
      const [payment, receipt] = await Promise.all([
        preCheck.paymentId ? PaymentModel.findById(preCheck.paymentId) : null,
        preCheck.receiptId ? PaymentReceiptModel.findById(preCheck.receiptId) : null
      ]);
      return {
        proof: this.serializeProof(full),
        payment,
        receipt,
        isIdempotentReplay: true
      };
    }

    const prevStatus = preCheck.status;
    if (
      prevStatus !== PaymentProofStatus.PENDING_REVIEW &&
      prevStatus !== PaymentProofStatus.UNDER_REVIEW
    ) {
      throw new ConflictError(
        `This payment proof has already been ${prevStatus.toLowerCase()}.`,
        ErrorCodes.PAYMENT_PROOF_ALREADY_REVIEWED
      );
    }

    const invoiceBefore = await InvoiceModel.findOne({
      _id: preCheck.invoiceId,
      tenantId: tId
    });
    if (!invoiceBefore || invoiceBefore.status === InvoiceStatus.VOID) {
      throw new ValidationError('Associated invoice is voided or missing.');
    }
    if (input.verifiedAmountPaise > invoiceBefore.outstandingBalance) {
      throw new AppError(
        400,
        `Approved amount (${formatPaiseToDisplayInr(input.verifiedAmountPaise)}) exceeds invoice outstanding balance (${formatPaiseToDisplayInr(invoiceBefore.outstandingBalance)}).`,
        ErrorCodes.PAYMENT_ALLOCATION_EXCEEDS_INVOICE
      );
    }

    const reviewTimestamp = new Date();
    const sanitizedUtr = input.utrReference
      ? sanitizePlainText(input.utrReference, 100)
      : preCheck.utrReference;

    // Atomic conditional lock on status so two concurrent approvals cannot proceed
    const claimed = await PaymentProofModel.findOneAndUpdate(
      {
        _id: pId,
        tenantId: tId,
        status: { $in: [PaymentProofStatus.PENDING_REVIEW, PaymentProofStatus.UNDER_REVIEW] }
      },
      {
        $set: {
          status: PaymentProofStatus.APPROVED,
          approvedAmountPaise: input.verifiedAmountPaise,
          reviewedBy: userId,
          reviewedAt: reviewTimestamp,
          ...(sanitizedUtr ? { utrReference: sanitizedUtr } : {})
        }
      },
      { returnDocument: 'after' }
    );

    if (!claimed) {
      throw new ConflictError(
        'This payment proof was already reviewed concurrently by another staff member.',
        ErrorCodes.PAYMENT_PROOF_ALREADY_REVIEWED
      );
    }

    let settlement: Awaited<ReturnType<typeof PaymentService.recordManualPayment>>;
    try {
      settlement = await PaymentService.recordManualPayment(tId, userId, {
        branchId: preCheck.branchId || undefined,
        customerId: preCheck.customerId,
        totalAmount: input.verifiedAmountPaise,
        currency: 'INR',
        method: PaymentMethod.UPI,
        paymentDate: reviewTimestamp,
        reference: sanitizedUtr || undefined,
        notes:
          input.notes ||
          `Manual UPI verification approved (Proof ${preCheck._id.toString()})`,
        idempotencyKey: `UPI_PROOF_${preCheck._id.toString()}`,
        allocations: [
          {
            invoiceId: preCheck.invoiceId,
            amount: input.verifiedAmountPaise
          }
        ]
      });
    } catch (err) {
      // Roll back claimed status cleanly if settlement failed
      await PaymentProofModel.updateOne(
        { _id: pId, tenantId: tId },
        {
          $set: { status: prevStatus },
          $unset: { approvedAmountPaise: 1, reviewedBy: 1, reviewedAt: 1 }
        }
      );
      throw err;
    }

    await PaymentProofModel.updateOne(
      { _id: pId, tenantId: tId },
      {
        $set: {
          paymentId: settlement.payment._id,
          receiptId: settlement.receipt._id
        }
      }
    );

    const remainingBalance = settlement.receipt.allocations[0]?.remainingInvoiceBalance ?? 0;
    const isFullyPaid = remainingBalance <= 0;

    if (isFullyPaid) {
      await CustomerPaymentRequestModel.updateMany(
        {
          tenantId: tId,
          invoiceId: preCheck.invoiceId,
          status: { $nin: [PaymentRequestStatus.CANCELLED, PaymentRequestStatus.EXPIRED] }
        },
        {
          $set: {
            status: PaymentRequestStatus.COMPLETED,
            completedAt: reviewTimestamp,
            updatedBy: userId
          }
        }
      );
    } else {
      await CustomerPaymentRequestModel.updateOne(
        { _id: preCheck.paymentRequestId, tenantId: tId },
        {
          $set: {
            status: PaymentRequestStatus.APPROVED,
            requestedAmountPaise: remainingBalance,
            updatedBy: userId
          }
        }
      );
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_PROOF_APPROVED',
      resourceType: 'PaymentProof',
      resourceId: pId.toString(),
      metadata: {
        paymentRequestId: preCheck.paymentRequestId.toString(),
        invoiceId: preCheck.invoiceId.toString(),
        paymentId: settlement.payment._id.toString(),
        paymentNumber: settlement.payment.paymentNumber,
        receiptId: settlement.receipt._id.toString(),
        receiptNumber: settlement.receipt.receiptNumber,
        approvedAmountPaise: input.verifiedAmountPaise,
        remainingBalancePaise: remainingBalance
      }
    });

    const [customer, tenant] = await Promise.all([
      CustomerModel.findOne({ _id: preCheck.customerId, tenantId: tId }),
      TenantModel.findById(tId)
    ]);

    if (customer?.email?.trim() && tenant) {
      const rendered = renderPaymentApprovedEmail({
        customerName: customer.fullName,
        businessName: tenant.name,
        invoiceNumber: invoiceBefore.invoiceNumber,
        approvedAmountFormatted: formatPaiseToDisplayInr(input.verifiedAmountPaise),
        remainingBalanceFormatted: formatPaiseToDisplayInr(remainingBalance),
        isFullyPaid,
        paymentNumber: settlement.payment.paymentNumber,
        receiptNumber: settlement.receipt.receiptNumber,
        utrReference: sanitizedUtr || undefined
      });
      void EmailService.send(
        {
          to: customer.email.trim(),
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text
        },
        'MANUAL_UPI_PAYMENT_APPROVED'
      ).catch((mailErr) => {
        logger.warn({ err: mailErr }, 'Payment approved email dispatch failed');
      });
    }

    const full = await this.getPaymentProofById(tId, pId.toString());
    return {
      proof: this.serializeProof(full),
      payment: settlement.payment,
      receipt: settlement.receipt,
      isIdempotentReplay: false
    };
  }

  public static async rejectProof(
    tenantId: string | Types.ObjectId,
    proofId: string,
    userId: Types.ObjectId,
    input: RejectPaymentProofInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    if (!Types.ObjectId.isValid(proofId)) {
      throw new ValidationError('Invalid payment proof ID.');
    }
    const pId = new Types.ObjectId(proofId);
    const reason = sanitizePlainText(input.reason, 500);
    if (!reason || reason.length < 3) {
      throw new ValidationError('Rejection reason must be at least 3 characters.');
    }

    const rejected = await PaymentProofModel.findOneAndUpdate(
      {
        _id: pId,
        tenantId: tId,
        status: { $in: [PaymentProofStatus.PENDING_REVIEW, PaymentProofStatus.UNDER_REVIEW] }
      },
      {
        $set: {
          status: PaymentProofStatus.REJECTED,
          rejectionReason: reason,
          reviewedBy: userId,
          reviewedAt: new Date(),
          ...(input.notes ? { customerNote: sanitizePlainText(input.notes, 400) } : {})
        }
      },
      { returnDocument: 'after' }
    );

    if (!rejected) {
      const existing = await PaymentProofModel.findOne({ _id: pId, tenantId: tId });
      if (!existing) {
        throw new NotFoundError('Payment proof not found.', ErrorCodes.PAYMENT_PROOF_NOT_FOUND);
      }
      throw new ConflictError(
        `This payment proof has already been ${existing.status.toLowerCase()}.`,
        ErrorCodes.PAYMENT_PROOF_ALREADY_REVIEWED
      );
    }

    const [reqDoc, invoice, customer, tenant] = await Promise.all([
      CustomerPaymentRequestModel.findOne({ _id: rejected.paymentRequestId, tenantId: tId }),
      InvoiceModel.findOne({ _id: rejected.invoiceId, tenantId: tId }),
      CustomerModel.findOne({ _id: rejected.customerId, tenantId: tId }),
      TenantModel.findById(tId)
    ]);

    if (
      reqDoc &&
      reqDoc.status !== PaymentRequestStatus.CANCELLED &&
      reqDoc.status !== PaymentRequestStatus.COMPLETED &&
      reqDoc.status !== PaymentRequestStatus.EXPIRED
    ) {
      if (invoice && invoice.outstandingBalance > 0 && invoice.status !== InvoiceStatus.VOID) {
        reqDoc.status = PaymentRequestStatus.REJECTED;
        reqDoc.requestedAmountPaise = invoice.outstandingBalance;
        reqDoc.updatedBy = userId;
        await reqDoc.save();
      }
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_PROOF_REJECTED',
      resourceType: 'PaymentProof',
      resourceId: rejected._id.toString(),
      metadata: {
        paymentRequestId: rejected.paymentRequestId.toString(),
        invoiceId: rejected.invoiceId.toString(),
        reason
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: rejected.branchId,
      category: NotificationCategory.PAYMENT,
      eventType: 'PAYMENT_PROOF_REJECTED',
      priority: NotificationPriority.MEDIUM,
      title: `Payment Verification Rejected (${invoice?.invoiceNumber || 'Invoice'})`,
      message: `Payment proof submitted by ${customer?.fullName || 'customer'} was rejected: ${reason}`,
      actionUrl: '/payments/pending-verification',
      entityType: 'PaymentProof',
      entityId: rejected._id.toString(),
      idempotencyKey: `proof_rej_staff_${rejected._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT]
      }
    });

    if (customer?.email?.trim() && tenant && invoice && reqDoc) {
      const rendered = renderPaymentRejectedEmail({
        customerName: customer.fullName,
        businessName: tenant.name,
        invoiceNumber: invoice.invoiceNumber,
        requestNumber: reqDoc.requestNumber,
        rejectionReason: reason
      });
      void EmailService.send(
        {
          to: customer.email.trim(),
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text
        },
        'MANUAL_UPI_PAYMENT_REJECTED'
      ).catch((mailErr) => {
        logger.warn({ err: mailErr }, 'Payment rejected email dispatch failed');
      });
    }

    const full = await this.getPaymentProofById(tId, rejected._id.toString());
    return this.serializeProof(full);
  }
}

