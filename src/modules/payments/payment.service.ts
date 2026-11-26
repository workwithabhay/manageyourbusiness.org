import { Types, ClientSession } from 'mongoose';
import crypto from 'crypto';
import { PaymentModel, IPayment, IPaymentInvoiceAllocation } from './payment.model';
import { PaymentReceiptModel, IPaymentReceipt } from './paymentReceipt.model';
import { PaymentCounterModel } from './paymentCounter.model';
import { InvoiceModel } from '../invoices/invoice.model';
import { TenantModel } from '../tenants/tenant.model';
import { CustomerModel } from '../customers/customer.model';
import {
  PaymentGatewayProviderName,
  PaymentMethod,
  PaymentReceiptStatus,
  PaymentStatus
} from '../../shared/enums/payment.enum';
import { InvoiceStatus } from '../../shared/enums/invoice.enum';
import { AppError, NotFoundError, ValidationError, ConflictError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { PaymentGatewayFactory } from './gateway/gateway.factory';
import { AuditService } from '../../shared/audit/audit.service';

export interface IRecordPaymentInput {
  branchId?: string | Types.ObjectId;
  customerId: string | Types.ObjectId;
  totalAmount: number; // Integer paise
  currency?: string;
  method: PaymentMethod;
  paymentDate?: Date;
  reference?: string;
  notes?: string;
  idempotencyKey?: string;
  allocations?: Array<{
    invoiceId: string | Types.ObjectId;
    amount: number; // Integer paise
  }>;
}

export interface ICreateGatewayOrderInput {
  branchId?: string | Types.ObjectId;
  customerId: string | Types.ObjectId;
  totalAmount: number; // Integer paise
  currency?: string;
  provider?: PaymentGatewayProviderName;
  idempotencyKey?: string;
  notes?: string;
  allocations?: Array<{
    invoiceId: string | Types.ObjectId;
    amount: number;
  }>;
}

export interface IVerifyGatewayPaymentInput {
  orderId: string;
  paymentId: string;
  signature: string;
  userId?: Types.ObjectId | 'SYSTEM';
}

export interface IProcessRefundInput {
  amount: number; // Integer paise
  reason: string;
}

export interface IListPaymentsQuery {
  customerId?: string;
  branchId?: string;
  status?: PaymentStatus;
  method?: PaymentMethod;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export class PaymentService {
  /**
   * Concurrency-safe atomic generation of sequential payment numbers.
   * Format: PAY-YYYY-XXXXXX
   */
  public static async generatePaymentNumber(
    tenantId: string | Types.ObjectId,
    date: Date = new Date(),
    session?: ClientSession
  ): Promise<string> {
    const tId = new Types.ObjectId(tenantId.toString());
    const period = date.getUTCFullYear().toString();

    let counter = null;
    let attempts = 0;
    while (!counter && attempts < 5) {
      attempts++;
      try {
        counter = await PaymentCounterModel.findOneAndUpdate(
          { tenantId: tId, period, type: 'PAYMENT' },
          { $inc: { seq: 1 } },
          {
            upsert: true,
            returnDocument: 'after',
            setDefaultsOnInsert: true
          }
        ).session(session || null);
      } catch (err: any) {
        if (err.code === 11000 && attempts < 5) {
          continue;
        }
        throw err;
      }
    }

    if (!counter) {
      throw new ValidationError('Failed to generate sequential payment number.');
    }

    const seqNumber = counter.seq.toString().padStart(6, '0');
    return `PAY-${period}-${seqNumber}`;
  }

  /**
   * Concurrency-safe atomic generation of sequential receipt numbers.
   * Format: REC-YYYY-XXXXXX
   */
  public static async generateReceiptNumber(
    tenantId: string | Types.ObjectId,
    date: Date = new Date(),
    session?: ClientSession
  ): Promise<string> {
    const tId = new Types.ObjectId(tenantId.toString());
    const period = date.getUTCFullYear().toString();

    let counter = null;
    let attempts = 0;
    while (!counter && attempts < 5) {
      attempts++;
      try {
        counter = await PaymentCounterModel.findOneAndUpdate(
          { tenantId: tId, period, type: 'RECEIPT' },
          { $inc: { seq: 1 } },
          {
            upsert: true,
            returnDocument: 'after',
            setDefaultsOnInsert: true
          }
        ).session(session || null);
      } catch (err: any) {
        if (err.code === 11000 && attempts < 5) {
          continue;
        }
        throw err;
      }
    }

    if (!counter) {
      throw new ValidationError('Failed to generate sequential receipt number.');
    }

    const seqNumber = counter.seq.toString().padStart(6, '0');
    return `REC-${period}-${seqNumber}`;
  }

  /**
   * Record manual payment, allocate to invoice(s), update invoice balances, and issue receipt.
   */
  public static async recordManualPayment(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId | 'SYSTEM',
    input: IRecordPaymentInput
  ): Promise<{ payment: IPayment; receipt: IPaymentReceipt }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const cId = new Types.ObjectId(input.customerId.toString());

    // Validate customer exists and belongs to tenant
    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId });
    if (!customer) {
      throw new NotFoundError('Customer not found for this tenant.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    // Check idempotency if key provided
    if (input.idempotencyKey) {
      const existingPayment = await PaymentModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existingPayment) {
        if (
          existingPayment.customerId.toString() !== cId.toString() ||
          existingPayment.totalAmount !== input.totalAmount ||
          existingPayment.method !== input.method
        ) {
          throw new ConflictError(
            'Idempotency key reused with conflicting payment parameters.',
            ErrorCodes.IDEMPOTENCY_CONFLICT
          );
        }
        const existingReceipt = await PaymentReceiptModel.findOne({
          tenantId: tId,
          paymentId: existingPayment._id
        });
        return { payment: existingPayment, receipt: existingReceipt! };
      }
    }

    if (!Number.isInteger(input.totalAmount) || input.totalAmount <= 0) {
      throw new ValidationError(
        'Payment amount must be a positive integer in minor units (paise).',
        ErrorCodes.PAYMENT_AMOUNT_INVALID
      );
    }

    // Fetch tenant details for receipt snapshot
    const tenant = await TenantModel.findById(tId);
    if (!tenant) {
      throw new NotFoundError('Tenant not found.', ErrorCodes.TENANT_NOT_FOUND);
    }

    const paymentDate = input.paymentDate ? new Date(input.paymentDate) : new Date();
    const paymentNumber = await this.generatePaymentNumber(tId, paymentDate);

    // Resolve allocations
    const finalAllocations: IPaymentInvoiceAllocation[] = [];
    const receiptAllocations: Array<{
      invoiceId: Types.ObjectId;
      invoiceNumber: string;
      allocatedAmount: number;
      remainingInvoiceBalance: number;
    }> = [];

    if (input.allocations && input.allocations.length > 0) {
      const sumAllocated = input.allocations.reduce((acc, curr) => acc + curr.amount, 0);
      if (sumAllocated !== input.totalAmount) {
        throw new ValidationError(
          `Sum of allocations (${sumAllocated}) does not match total amount (${input.totalAmount}).`,
          ErrorCodes.PAYMENT_AMOUNT_INVALID
        );
      }

      for (const alloc of input.allocations) {
        const invId = new Types.ObjectId(alloc.invoiceId.toString());
        const invoice = await InvoiceModel.findOne({ _id: invId, tenantId: tId, customerId: cId });
        if (!invoice) {
          throw new NotFoundError(
            `Invoice ${alloc.invoiceId} not found for this customer.`,
            ErrorCodes.INVOICE_NOT_FOUND
          );
        }

        if (invoice.status === InvoiceStatus.VOID) {
          throw new ValidationError(
            `Invoice ${invoice.invoiceNumber} is voided and cannot accept payment.`,
            ErrorCodes.VALIDATION_ERROR
          );
        }

        if (alloc.amount > invoice.outstandingBalance) {
          throw new AppError(
            400,
            `Allocation amount (${alloc.amount}) exceeds invoice ${invoice.invoiceNumber} outstanding balance (${invoice.outstandingBalance}).`,
            ErrorCodes.PAYMENT_ALLOCATION_EXCEEDS_INVOICE
          );
        }

        invoice.paidAmount = (invoice.paidAmount || 0) + alloc.amount;
        invoice.lastPaymentDate = paymentDate;
        await invoice.save();

        finalAllocations.push({
          invoiceId: invoice._id,
          invoiceNumber: invoice.invoiceNumber,
          amount: alloc.amount
        });

        receiptAllocations.push({
          invoiceId: invoice._id,
          invoiceNumber: invoice.invoiceNumber,
          allocatedAmount: alloc.amount,
          remainingInvoiceBalance: invoice.outstandingBalance
        });
      }
    } else {
      // Auto-allocate FIFO to outstanding invoices
      let remainingToAllocate = input.totalAmount;
      const unpaidInvoices = await InvoiceModel.find({
        tenantId: tId,
        customerId: cId,
        status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] },
        outstandingBalance: { $gt: 0 }
      }).sort({ dueDate: 1, createdAt: 1 });

      for (const invoice of unpaidInvoices) {
        if (remainingToAllocate <= 0) break;
        const allocAmount = Math.min(remainingToAllocate, invoice.outstandingBalance);
        if (allocAmount > 0) {
          invoice.paidAmount = (invoice.paidAmount || 0) + allocAmount;
          invoice.lastPaymentDate = paymentDate;
          await invoice.save();

          finalAllocations.push({
            invoiceId: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            amount: allocAmount
          });

          receiptAllocations.push({
            invoiceId: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            allocatedAmount: allocAmount,
            remainingInvoiceBalance: invoice.outstandingBalance
          });

          remainingToAllocate -= allocAmount;
        }
      }
    }

    // Create Payment record
    const payment = await PaymentModel.create({
      tenantId: tId,
      branchId: input.branchId ? new Types.ObjectId(input.branchId.toString()) : customer.branchId,
      customerId: cId,
      paymentNumber,
      invoiceAllocations: finalAllocations,
      totalAmount: input.totalAmount,
      currency: input.currency || 'INR',
      method: input.method,
      status: PaymentStatus.SUCCESS,
      paymentDate,
      reference: input.reference,
      recordedBy: userId,
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
      refunds: [],
      refundedAmount: 0
    });

    // Create Receipt
    const receiptNumber = await this.generateReceiptNumber(tId, paymentDate);
    const receipt = await PaymentReceiptModel.create({
      tenantId: tId,
      branchId: payment.branchId,
      customerId: cId,
      paymentId: payment._id,
      receiptNumber,
      businessSnapshot: {
        name: tenant.name,
        category: (tenant as any).category || 'Business',
        address: tenant.address,
        contactEmail: (tenant as any).contactEmail,
        contactPhone: (tenant as any).contactPhone,
        logoUrl: (tenant as any).logoUrl
      },
      customerSnapshot: {
        customerCode: customer.customerCode,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        address: customer.address
      },
      paymentDetails: {
        paymentNumber: payment.paymentNumber,
        totalAmount: payment.totalAmount,
        currency: payment.currency,
        method: payment.method,
        paymentDate: payment.paymentDate,
        reference: payment.reference
      },
      allocations: receiptAllocations,
      status: PaymentReceiptStatus.ISSUED,
      issuedAt: new Date(),
      issuedBy: userId
    });

    payment.receiptId = receipt._id;
    payment.receiptNumber = receipt.receiptNumber;
    await payment.save();

    // Reconcile defaulter status if customer cleared all overdue obligations
    await this.reconcileCustomerDefaulterStatus(tId, cId);

    // Audit logging
    await AuditService.log({
      actorId: userId === 'SYSTEM' ? undefined : userId,
      actorType: userId === 'SYSTEM' ? 'SYSTEM' : 'USER',
      tenantId: tId,
      action: 'PAYMENT_RECORDED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        paymentNumber: payment.paymentNumber,
        totalAmount: payment.totalAmount,
        method: payment.method,
        receiptNumber: receipt.receiptNumber,
        allocatedInvoiceCount: finalAllocations.length
      }
    });

    return { payment, receipt };
  }

  /**
   * Initiate Gateway Order for Online Payment (Razorpay or Mock).
   */
  public static async createGatewayOrder(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId | 'SYSTEM',
    input: ICreateGatewayOrderInput
  ): Promise<{ payment: IPayment; order: any }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const cId = new Types.ObjectId(input.customerId.toString());

    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId });
    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    if (input.idempotencyKey) {
      const existingPayment = await PaymentModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existingPayment) {
        if (
          existingPayment.customerId.toString() !== cId.toString() ||
          existingPayment.totalAmount !== input.totalAmount
        ) {
          throw new ConflictError(
            'Idempotency key reused with conflicting order parameters.',
            ErrorCodes.IDEMPOTENCY_CONFLICT
          );
        }
        return {
          payment: existingPayment,
          order: {
            orderId: existingPayment.gateway?.orderId,
            amount: existingPayment.totalAmount,
            currency: existingPayment.currency
          }
        };
      }
    }

    const paymentDate = new Date();
    const paymentNumber = await this.generatePaymentNumber(tId, paymentDate);
    const providerName = input.provider || PaymentGatewayProviderName.RAZORPAY;
    const gateway = PaymentGatewayFactory.getProvider(providerName);

    const gatewayOrder = await gateway.createOrder({
      amount: input.totalAmount,
      currency: input.currency || 'INR',
      receipt: paymentNumber,
      notes: {
        tenantId: tId.toString(),
        customerId: cId.toString(),
        paymentNumber
      }
    });

    // Form invoice allocation references
    const tentativeAllocations: IPaymentInvoiceAllocation[] = [];
    if (input.allocations && input.allocations.length > 0) {
      for (const a of input.allocations) {
        const inv = await InvoiceModel.findOne({ _id: a.invoiceId, tenantId: tId, customerId: cId });
        if (inv) {
          tentativeAllocations.push({
            invoiceId: inv._id,
            invoiceNumber: inv.invoiceNumber,
            amount: a.amount
          });
        }
      }
    }

    const payment = await PaymentModel.create({
      tenantId: tId,
      branchId: input.branchId ? new Types.ObjectId(input.branchId.toString()) : customer.branchId,
      customerId: cId,
      paymentNumber,
      invoiceAllocations: tentativeAllocations,
      totalAmount: input.totalAmount,
      currency: input.currency || 'INR',
      method: PaymentMethod.ONLINE_GATEWAY,
      status: PaymentStatus.PENDING,
      paymentDate,
      gateway: {
        provider: providerName,
        orderId: gatewayOrder.orderId,
        status: gatewayOrder.status,
        rawResponse: gatewayOrder.rawResponse
      },
      recordedBy: userId,
      notes: input.notes,
      idempotencyKey: input.idempotencyKey,
      refunds: [],
      refundedAmount: 0
    });

    return { payment, order: gatewayOrder };
  }

  /**
   * Verify Gateway signature and complete settlement.
   */
  public static async verifyGatewayPayment(
    tenantId: string | Types.ObjectId,
    input: IVerifyGatewayPaymentInput
  ): Promise<{ payment: IPayment; receipt: IPaymentReceipt }> {
    const tId = new Types.ObjectId(tenantId.toString());

    const payment = await PaymentModel.findOne({
      tenantId: tId,
      'gateway.orderId': input.orderId
    });

    if (!payment) {
      throw new NotFoundError('Payment order not found.', ErrorCodes.PAYMENT_NOT_FOUND);
    }

    // Idempotent: if already SUCCESS, return existing payment & receipt
    if (payment.status === PaymentStatus.SUCCESS) {
      const receipt = await PaymentReceiptModel.findOne({ tenantId: tId, paymentId: payment._id });
      return { payment, receipt: receipt! };
    }

    const providerName = payment.gateway?.provider || PaymentGatewayProviderName.RAZORPAY;
    const gateway = PaymentGatewayFactory.getProvider(providerName);

    const isValid = gateway.verifyPaymentSignature({
      orderId: input.orderId,
      paymentId: input.paymentId,
      signature: input.signature
    });

    if (!isValid) {
      payment.status = PaymentStatus.FAILED;
      if (payment.gateway) {
        payment.gateway.status = 'failed';
        payment.gateway.paymentId = input.paymentId;
        payment.gateway.signature = input.signature;
      }
      await payment.save();

      throw new AppError(
        400,
        'Invalid payment signature from gateway.',
        ErrorCodes.PAYMENT_SIGNATURE_INVALID
      );
    }

    // Signature verified! Complete settlement
    return await this.settlePayment(
      payment,
      input.paymentId,
      input.signature,
      input.userId || 'SYSTEM'
    );
  }

  /**
   * Process Gateway Webhook payload safely with raw body HMAC verification.
   */
  public static async processWebhook(
    rawBody: Buffer | string,
    signature: string,
    providerName: PaymentGatewayProviderName = PaymentGatewayProviderName.RAZORPAY
  ): Promise<{ received: boolean; status?: string }> {
    const gateway = PaymentGatewayFactory.getProvider(providerName);

    const isValid = gateway.verifyWebhookSignature({
      rawBody,
      signature
    });

    if (!isValid) {
      throw new AppError(
        400,
        'Webhook signature verification failed.',
        ErrorCodes.PAYMENT_WEBHOOK_INVALID
      );
    }

    const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    const body = JSON.parse(bodyString);
    const parsedEvent = gateway.parseWebhookPayload(body);

    if (!parsedEvent.orderId && !parsedEvent.paymentId) {
      return { received: true, status: 'ignored_no_identifiers' };
    }

    // Find payment by gateway orderId or paymentId
    const query: any = {};
    if (parsedEvent.orderId) {
      query['gateway.orderId'] = parsedEvent.orderId;
    } else if (parsedEvent.paymentId) {
      query['gateway.paymentId'] = parsedEvent.paymentId;
    }

    const payment = await PaymentModel.findOne(query);
    if (!payment) {
      return { received: true, status: 'payment_not_found_ignored' };
    }

    if (payment.status === PaymentStatus.SUCCESS) {
      return { received: true, status: 'already_processed' };
    }

    if (parsedEvent.status === PaymentStatus.SUCCESS) {
      await this.settlePayment(
        payment,
        parsedEvent.paymentId || 'webhook_captured',
        signature,
        'SYSTEM'
      );
      return { received: true, status: 'settled_success' };
    } else if (parsedEvent.status === PaymentStatus.FAILED) {
      payment.status = PaymentStatus.FAILED;
      if (payment.gateway) {
        payment.gateway.status = 'failed';
        payment.gateway.rawResponse = parsedEvent.payload;
      }
      await payment.save();
      return { received: true, status: 'marked_failed' };
    }

    return { received: true, status: 'event_acknowledged' };
  }

  /**
   * Internal settlement method for verified gateway payments and captured webhooks.
   */
  private static async settlePayment(
    payment: IPayment,
    paymentId: string,
    signature: string,
    actor: Types.ObjectId | 'SYSTEM'
  ): Promise<{ payment: IPayment; receipt: IPaymentReceipt }> {
    const tId = payment.tenantId;
    const cId = payment.customerId;

    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId });
    if (!customer) {
      throw new NotFoundError('Customer not found for payment.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    const tenant = await TenantModel.findById(tId);
    if (!tenant) {
      throw new NotFoundError('Tenant not found.', ErrorCodes.TENANT_NOT_FOUND);
    }

    // Allocate to invoices if not already allocated
    const receiptAllocations: Array<{
      invoiceId: Types.ObjectId;
      invoiceNumber: string;
      allocatedAmount: number;
      remainingInvoiceBalance: number;
    }> = [];

    if (payment.invoiceAllocations && payment.invoiceAllocations.length > 0) {
      for (const alloc of payment.invoiceAllocations) {
        const inv = await InvoiceModel.findOne({ _id: alloc.invoiceId, tenantId: tId, customerId: cId });
        if (inv && inv.status !== InvoiceStatus.VOID) {
          const allocAmount = Math.min(alloc.amount, inv.outstandingBalance);
          inv.paidAmount = (inv.paidAmount || 0) + allocAmount;
          inv.lastPaymentDate = new Date();
          await inv.save();

          receiptAllocations.push({
            invoiceId: inv._id,
            invoiceNumber: inv.invoiceNumber,
            allocatedAmount: allocAmount,
            remainingInvoiceBalance: inv.outstandingBalance
          });
        }
      }
    } else {
      // Auto-allocate FIFO
      let remainingToAllocate = payment.totalAmount;
      const unpaidInvoices = await InvoiceModel.find({
        tenantId: tId,
        customerId: cId,
        status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] },
        outstandingBalance: { $gt: 0 }
      }).sort({ dueDate: 1, createdAt: 1 });

      const finalAllocations: IPaymentInvoiceAllocation[] = [];
      for (const invoice of unpaidInvoices) {
        if (remainingToAllocate <= 0) break;
        const allocAmount = Math.min(remainingToAllocate, invoice.outstandingBalance);
        if (allocAmount > 0) {
          invoice.paidAmount = (invoice.paidAmount || 0) + allocAmount;
          invoice.lastPaymentDate = new Date();
          await invoice.save();

          finalAllocations.push({
            invoiceId: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            amount: allocAmount
          });

          receiptAllocations.push({
            invoiceId: invoice._id,
            invoiceNumber: invoice.invoiceNumber,
            allocatedAmount: allocAmount,
            remainingInvoiceBalance: invoice.outstandingBalance
          });

          remainingToAllocate -= allocAmount;
        }
      }
      payment.invoiceAllocations = finalAllocations;
    }

    // Update payment record
    payment.status = PaymentStatus.SUCCESS;
    if (payment.gateway) {
      payment.gateway.paymentId = paymentId;
      payment.gateway.signature = signature;
      payment.gateway.status = 'captured';
    }

    // Issue receipt
    const receiptNumber = await this.generateReceiptNumber(tId, payment.paymentDate);
    const receipt = await PaymentReceiptModel.create({
      tenantId: tId,
      branchId: payment.branchId,
      customerId: cId,
      paymentId: payment._id,
      receiptNumber,
      businessSnapshot: {
        name: tenant.name,
        category: (tenant as any).category || 'Business',
        address: tenant.address,
        contactEmail: (tenant as any).contactEmail,
        contactPhone: (tenant as any).contactPhone,
        logoUrl: (tenant as any).logoUrl
      },
      customerSnapshot: {
        customerCode: customer.customerCode,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        address: customer.address
      },
      paymentDetails: {
        paymentNumber: payment.paymentNumber,
        totalAmount: payment.totalAmount,
        currency: payment.currency,
        method: payment.method,
        paymentDate: payment.paymentDate,
        reference: paymentId
      },
      allocations: receiptAllocations,
      status: PaymentReceiptStatus.ISSUED,
      issuedAt: new Date(),
      issuedBy: actor
    });

    payment.receiptId = receipt._id;
    payment.receiptNumber = receipt.receiptNumber;
    await payment.save();

    // Reconcile defaulter status
    await this.reconcileCustomerDefaulterStatus(tId, cId);

    // Audit log
    await AuditService.log({
      actorId: actor === 'SYSTEM' ? undefined : actor,
      actorType: actor === 'SYSTEM' ? 'SYSTEM' : 'USER',
      tenantId: tId,
      action: 'PAYMENT_VERIFIED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        paymentNumber: payment.paymentNumber,
        totalAmount: payment.totalAmount,
        method: payment.method,
        receiptNumber: receipt.receiptNumber,
        gatewayPaymentId: paymentId
      }
    });

    return { payment, receipt };
  }

  /**
   * Process refund, reversibly adjusting invoice balances and updating receipt state.
   */
  public static async processRefund(
    tenantId: string | Types.ObjectId,
    paymentId: string | Types.ObjectId,
    userId: Types.ObjectId | 'SYSTEM',
    input: IProcessRefundInput
  ): Promise<IPayment> {
    const tId = new Types.ObjectId(tenantId.toString());
    const pId = new Types.ObjectId(paymentId.toString());

    const payment = await PaymentModel.findOne({ _id: pId, tenantId: tId });
    if (!payment) {
      throw new NotFoundError('Payment not found.', ErrorCodes.PAYMENT_NOT_FOUND);
    }

    if (
      payment.status !== PaymentStatus.SUCCESS &&
      payment.status !== PaymentStatus.PARTIALLY_REFUNDED
    ) {
      throw new ValidationError(
        `Cannot refund payment in ${payment.status} status.`,
        ErrorCodes.PAYMENT_ALREADY_REFUNDED
      );
    }

    if (!Number.isInteger(input.amount) || input.amount <= 0) {
      throw new ValidationError(
        'Refund amount must be a positive integer in paise.',
        ErrorCodes.PAYMENT_AMOUNT_INVALID
      );
    }

    const availableRefundable = payment.totalAmount - (payment.refundedAmount || 0);
    if (input.amount > availableRefundable) {
      throw new AppError(
        400,
        `Refund amount (${input.amount}) exceeds remaining refundable amount (${availableRefundable}).`,
        ErrorCodes.PAYMENT_REFUND_EXCEEDS_PAID
      );
    }

    // Reverse allocation on invoices in reverse order
    let amountToReverse = input.amount;
    const allocations = [...(payment.invoiceAllocations || [])].reverse();

    for (const alloc of allocations) {
      if (amountToReverse <= 0) break;
      const invoice = await InvoiceModel.findOne({
        _id: alloc.invoiceId,
        tenantId: tId
      });

      if (invoice) {
        const reversePart = Math.min(amountToReverse, alloc.amount);
        invoice.paidAmount = Math.max(0, (invoice.paidAmount || 0) - reversePart);
        // Pre-save recalculates outstanding balance and transitions status
        await invoice.save();
        amountToReverse -= reversePart;
      }
    }

    const refundEntry = {
      refundId: `ref_${crypto.randomBytes(6).toString('hex')}`,
      amount: input.amount,
      reason: input.reason,
      status: 'SUCCESS',
      processedAt: new Date(),
      processedBy: userId
    };

    payment.refunds.push(refundEntry);
    payment.refundedAmount = (payment.refundedAmount || 0) + input.amount;

    if (payment.refundedAmount >= payment.totalAmount) {
      payment.status = PaymentStatus.REFUNDED;
      // Fully refunded: cancel receipt if exists
      if (payment.receiptId) {
        await PaymentReceiptModel.updateOne(
          { _id: payment.receiptId, tenantId: tId },
          {
            $set: {
              status: PaymentReceiptStatus.CANCELLED,
              cancellationReason: `Payment fully refunded: ${input.reason}`,
              cancelledAt: new Date(),
              cancelledBy: userId === 'SYSTEM' ? undefined : userId
            }
          }
        );
      }
    } else {
      payment.status = PaymentStatus.PARTIALLY_REFUNDED;
    }

    await payment.save();

    await AuditService.log({
      actorId: userId === 'SYSTEM' ? undefined : userId,
      actorType: userId === 'SYSTEM' ? 'SYSTEM' : 'USER',
      tenantId: tId,
      action: 'PAYMENT_REFUNDED',
      resourceType: 'Payment',
      resourceId: payment._id.toString(),
      metadata: {
        refundId: refundEntry.refundId,
        amount: input.amount,
        reason: input.reason,
        refundedAmount: payment.refundedAmount,
        status: payment.status
      }
    });

    return payment;
  }

  /**
   * List payments with filtering, pagination, and multi-tenant isolation.
   */
  public static async listPayments(
    tenantId: string | Types.ObjectId,
    query: IListPaymentsQuery
  ): Promise<{ data: IPayment[]; total: number; page: number; limit: number; totalPages: number }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: any = { tenantId: tId };

    if (query.customerId) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.method) {
      filter.method = query.method;
    }
    if (query.startDate || query.endDate) {
      filter.paymentDate = {};
      if (query.startDate) {
        filter.paymentDate.$gte = new Date(query.startDate);
      }
      if (query.endDate) {
        filter.paymentDate.$lte = new Date(query.endDate);
      }
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      PaymentModel.find(filter).sort({ paymentDate: -1, createdAt: -1 }).skip(skip).limit(limit),
      PaymentModel.countDocuments(filter)
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    };
  }

  /**
   * Get single payment by ID.
   */
  public static async getPaymentById(
    tenantId: string | Types.ObjectId,
    paymentId: string | Types.ObjectId
  ): Promise<IPayment> {
    const tId = new Types.ObjectId(tenantId.toString());
    const pId = new Types.ObjectId(paymentId.toString());

    const payment = await PaymentModel.findOne({ _id: pId, tenantId: tId });
    if (!payment) {
      throw new NotFoundError('Payment not found.', ErrorCodes.PAYMENT_NOT_FOUND);
    }
    return payment;
  }

  /**
   * Get receipt by payment ID.
   */
  public static async getReceiptByPaymentId(
    tenantId: string | Types.ObjectId,
    paymentId: string | Types.ObjectId
  ): Promise<IPaymentReceipt> {
    const tId = new Types.ObjectId(tenantId.toString());
    const pId = new Types.ObjectId(paymentId.toString());

    const receipt = await PaymentReceiptModel.findOne({ tenantId: tId, paymentId: pId });
    if (!receipt) {
      throw new NotFoundError('Payment receipt not found.', ErrorCodes.PAYMENT_RECEIPT_NOT_FOUND);
    }
    return receipt;
  }

  /**
   * Get receipt by receipt ID.
   */
  public static async getReceiptById(
    tenantId: string | Types.ObjectId,
    receiptId: string | Types.ObjectId
  ): Promise<IPaymentReceipt> {
    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(receiptId.toString());

    const receipt = await PaymentReceiptModel.findOne({ _id: rId, tenantId: tId });
    if (!receipt) {
      throw new NotFoundError('Payment receipt not found.', ErrorCodes.PAYMENT_RECEIPT_NOT_FOUND);
    }
    return receipt;
  }

  /**
   * Cancel receipt with reason and audit record.
   */
  public static async cancelReceipt(
    tenantId: string | Types.ObjectId,
    receiptId: string | Types.ObjectId,
    userId: Types.ObjectId,
    reason: string
  ): Promise<IPaymentReceipt> {
    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(receiptId.toString());

    const receipt = await PaymentReceiptModel.findOne({ _id: rId, tenantId: tId });
    if (!receipt) {
      throw new NotFoundError('Receipt not found.', ErrorCodes.PAYMENT_RECEIPT_NOT_FOUND);
    }

    if (receipt.status === PaymentReceiptStatus.CANCELLED) {
      return receipt;
    }

    receipt.status = PaymentReceiptStatus.CANCELLED;
    receipt.cancellationReason = reason;
    receipt.cancelledAt = new Date();
    receipt.cancelledBy = userId;
    await receipt.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'PAYMENT_RECEIPT_CANCELLED',
      resourceType: 'PaymentReceipt',
      resourceId: receipt._id.toString(),
      metadata: {
        receiptNumber: receipt.receiptNumber,
        reason
      }
    });

    return receipt;
  }

  /**
   * Financial analytics and dashboard metrics.
   */
  public static async getPaymentAnalytics(
    tenantId: string | Types.ObjectId,
    dateRange?: { startDate?: string; endDate?: string }
  ): Promise<{
    totalCollectedPaise: number;
    totalRefundedPaise: number;
    netCollectedPaise: number;
    paymentCount: number;
    methodBreakdown: Array<{ method: string; count: number; totalPaise: number }>;
    totalOutstandingPaise: number;
    defaulterCount: number;
  }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const matchFilter: any = {
      tenantId: tId,
      status: { $in: [PaymentStatus.SUCCESS, PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED] }
    };

    if (dateRange?.startDate || dateRange?.endDate) {
      matchFilter.paymentDate = {};
      if (dateRange.startDate) matchFilter.paymentDate.$gte = new Date(dateRange.startDate);
      if (dateRange.endDate) matchFilter.paymentDate.$lte = new Date(dateRange.endDate);
    }

    const [paymentAgg, invoiceAgg, defaulterCount] = await Promise.all([
      PaymentModel.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: '$method',
            count: { $sum: 1 },
            totalPaise: { $sum: '$totalAmount' },
            refundedPaise: { $sum: '$refundedAmount' }
          }
        }
      ]),
      InvoiceModel.aggregate([
        {
          $match: {
            tenantId: tId,
            status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] }
          }
        },
        {
          $group: {
            _id: null,
            totalOutstanding: { $sum: '$outstandingBalance' }
          }
        }
      ]),
      CustomerModel.countDocuments({ tenantId: tId, isDefaulter: true })
    ]);

    let totalCollectedPaise = 0;
    let totalRefundedPaise = 0;
    const methodBreakdown: Array<{ method: string; count: number; totalPaise: number }> = [];

    for (const row of paymentAgg) {
      totalCollectedPaise += row.totalPaise;
      totalRefundedPaise += row.refundedPaise || 0;
      methodBreakdown.push({
        method: row._id,
        count: row.count,
        totalPaise: row.totalPaise
      });
    }

    const totalOutstandingPaise = invoiceAgg[0]?.totalOutstanding || 0;
    const netCollectedPaise = totalCollectedPaise - totalRefundedPaise;

    return {
      totalCollectedPaise,
      totalRefundedPaise,
      netCollectedPaise,
      paymentCount: paymentAgg.reduce((acc, curr) => acc + curr.count, 0),
      methodBreakdown,
      totalOutstandingPaise,
      defaulterCount
    };
  }

  /**
   * Reconcile customer defaulter status based on current overdue invoices.
   */
  public static async reconcileCustomerDefaulterStatus(
    tenantId: Types.ObjectId,
    customerId: Types.ObjectId,
    session?: ClientSession
  ): Promise<void> {
    const customer = await CustomerModel.findOne({ _id: customerId, tenantId }).session(session || null);
    if (!customer) return;

    const now = new Date();
    const overdueInvoices = await InvoiceModel.find({
      tenantId,
      customerId,
      status: { $nin: [InvoiceStatus.PAID, InvoiceStatus.VOID] },
      dueDate: { $lt: now },
      outstandingBalance: { $gt: 0 }
    }).session(session || null);

    if (customer.isDefaulter && overdueInvoices.length === 0) {
      customer.isDefaulter = false;
      customer.defaulterSince = undefined;
      customer.defaulterReason = undefined;
      if (!customer.defaulterHistory) {
        customer.defaulterHistory = [];
      }
      customer.defaulterHistory.push({
        status: false,
        reason: 'All overdue invoices settled',
        timestamp: new Date(),
        changedBy: 'SYSTEM'
      });
      await customer.save({ session });
    }
  }

  /**
   * Mark customer as defaulter.
   */
  public static async markCustomerDefaulter(
    tenantId: Types.ObjectId,
    customerId: Types.ObjectId,
    reason: string,
    actor: Types.ObjectId | 'SYSTEM' = 'SYSTEM',
    session?: ClientSession
  ): Promise<void> {
    const customer = await CustomerModel.findOne({ _id: customerId, tenantId }).session(session || null);
    if (!customer) return;

    if (!customer.isDefaulter) {
      customer.isDefaulter = true;
      customer.defaulterSince = new Date();
      customer.defaulterReason = reason;
      if (!customer.defaulterHistory) {
        customer.defaulterHistory = [];
      }
      customer.defaulterHistory.push({
        status: true,
        reason,
        timestamp: new Date(),
        changedBy: actor
      });
      await customer.save({ session });
    }
  }
}
