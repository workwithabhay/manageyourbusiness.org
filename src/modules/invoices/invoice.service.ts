import { Types, ClientSession } from 'mongoose';
import { InvoiceModel, IInvoice, IInvoiceLineItem, IInvoiceBusinessSnapshot, IInvoiceCustomerSnapshot, IInvoiceBillingPeriod } from './invoice.model';
import { InvoiceCounterModel } from './invoiceCounter.model';
import { TenantModel } from '../tenants/tenant.model';
import { CustomerModel } from '../customers/customer.model';
import { ListInvoicesQueryInput, VoidInvoiceInput } from './invoice.validation';
import { InvoiceStatus } from '../../shared/enums/invoice.enum';
import { NotFoundError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { NotificationService } from '../notifications/notification.service';
import { CustomerPaymentRequestModel } from '../payments/customerPaymentRequest.model';
import { PaymentRequestStatus } from '../../shared/enums/payment.enum';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface ICreateInvoiceInput {
  customerId: Types.ObjectId;
  membershipId?: Types.ObjectId;
  issueDate?: Date;
  dueDate: Date;
  lineItems: IInvoiceLineItem[];
  subtotal: number;
  discountTotal?: number;
  taxTotal?: number;
  totalAmount: number;
  currency?: string;
  idempotencyKey?: string;
  createdBy: Types.ObjectId;
  businessSnapshot?: IInvoiceBusinessSnapshot;
  customerSnapshot?: IInvoiceCustomerSnapshot;
  billingPeriod?: IInvoiceBillingPeriod;
}

export class InvoiceService {
  /**
   * Concurrency-safe atomic generation of sequential invoice numbers.
   * Format: INV-YYYY-XXXXXX (e.g. INV-2026-000001)
   */
  public static async generateInvoiceNumber(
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
        counter = await InvoiceCounterModel.findOneAndUpdate(
          { tenantId: tId, period },
          { $inc: { seq: 1 } },
          {
            upsert: true,
            returnDocument: 'after',
            setDefaultsOnInsert: true
          }
        );
      } catch (err: any) {
        if (err.code === 11000 && attempts < 5) {
          continue;
        }
        throw err;
      }
    }

    if (!counter) {
      throw new ValidationError('Failed to generate sequential invoice number.');
    }

    const seqNumber = counter.seq.toString().padStart(6, '0');
    return `INV-${period}-${seqNumber}`;
  }

  /**
   * Create an invoice with immutable snapshots of tenant and customer.
   */
  public static async createInvoice(
    tenantId: string | Types.ObjectId,
    input: ICreateInvoiceInput,
    session?: ClientSession
  ): Promise<IInvoice> {
    const tId = new Types.ObjectId(tenantId.toString());

    // Check idempotency if provided
    if (input.idempotencyKey) {
      const existing = await InvoiceModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      }).session(session || null);
      if (existing) {
        return existing;
      }
    }

    let businessSnapshot = input.businessSnapshot;
    let customerSnapshot = input.customerSnapshot;

    if (!businessSnapshot || !customerSnapshot) {
      const [tenant, customer] = await Promise.all([
        TenantModel.findById(tId),
        CustomerModel.findOne({ _id: input.customerId, tenantId: tId })
      ]);

      if (!tenant) {
        throw new NotFoundError('Tenant not found.', ErrorCodes.TENANT_NOT_FOUND);
      }
      if (!customer) {
        throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
      }

      businessSnapshot = businessSnapshot || {
        name: tenant.name,
        category: tenant.category,
        address: tenant.address,
        logoUrl: tenant.logoUrl,
        contactEmail: undefined,
        contactPhone: undefined
      };

      customerSnapshot = customerSnapshot || {
        customerCode: customer.customerCode,
        fullName: customer.fullName,
        email: customer.email,
        phone: customer.phone,
        address: customer.address
      };
    }

    const issueDate = input.issueDate || new Date();
    const invoiceNumber = await this.generateInvoiceNumber(tId, issueDate);

    const invoiceDocs = await InvoiceModel.create(
      [
        {
          tenantId: tId,
          invoiceNumber,
          customerId: input.customerId,
          membershipId: input.membershipId,
          billingPeriod: input.billingPeriod,
          issueDate,
          dueDate: input.dueDate,
          businessSnapshot,
          customerSnapshot,
          lineItems: input.lineItems,
          subtotal: input.subtotal,
          discountTotal: input.discountTotal || 0,
          taxTotal: input.taxTotal || 0,
          totalAmount: input.totalAmount,
          currency: input.currency || 'INR',
          status: InvoiceStatus.ISSUED,
          idempotencyKey: input.idempotencyKey,
          createdBy: input.createdBy,
          updatedBy: input.createdBy
        }
      ],
      session ? { session } : {}
    );

    const created = invoiceDocs[0];
    if (!session && !input.membershipId) {
      const amountStr = NotificationService.formatInrFromPaise(created.totalAmount);
      void NotificationService.trigger({
        tenantId: tId,
        category: NotificationCategory.INVOICE,
        eventType: 'INVOICE_GENERATED',
        priority: NotificationPriority.MEDIUM,
        title: `Invoice Generated: ${created.invoiceNumber}`,
        message: `Invoice ${created.invoiceNumber} (${amountStr}) has been issued for ${customerSnapshot.fullName}.`,
        actionUrl: '/invoices',
        entityType: 'Invoice',
        entityId: created._id.toString(),
        idempotencyKey: `inv_gen_staff_${created._id.toString()}`,
        target: {
          type: 'TENANT_STAFF',
          roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT]
        }
      });
      void NotificationService.trigger({
        tenantId: tId,
        category: NotificationCategory.INVOICE,
        eventType: 'INVOICE_GENERATED',
        priority: NotificationPriority.MEDIUM,
        title: `New Invoice ${created.invoiceNumber}`,
        message: `A new invoice ${created.invoiceNumber} for ${amountStr} has been issued.`,
        actionUrl: '/invoices',
        entityType: 'Invoice',
        entityId: created._id.toString(),
        idempotencyKey: `inv_gen_cust_${created._id.toString()}`,
        target: { type: 'CUSTOMER', customerId: input.customerId }
      });
    }

    return created;
  }

  /**
   * Get invoice by ID
   */
  public static async getInvoiceById(
    tenantId: string | Types.ObjectId,
    invoiceId: string
  ): Promise<IInvoice> {
    if (!Types.ObjectId.isValid(invoiceId)) {
      throw new ValidationError('Invalid invoice ID format.');
    }

    const invoice = await InvoiceModel.findOne({
      _id: new Types.ObjectId(invoiceId),
      tenantId: new Types.ObjectId(tenantId.toString())
    })
      .populate('customerId', 'customerCode fullName email phone status')
      .populate('membershipId', 'membershipNumber status startDate endDate');

    if (!invoice) {
      throw new NotFoundError('Invoice not found.', ErrorCodes.INVOICE_NOT_FOUND);
    }

    return invoice;
  }

  /**
   * List invoices with filtering and pagination
   */
  public static async listInvoices(
    tenantId: string | Types.ObjectId,
    query: ListInvoicesQueryInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    if (query.customerId) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.membershipId) {
      filter.membershipId = new Types.ObjectId(query.membershipId);
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.startDate || query.endDate) {
      filter.issueDate = {};
      if (query.startDate) filter.issueDate.$gte = query.startDate;
      if (query.endDate) filter.issueDate.$lte = query.endDate;
    }
    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [
        { invoiceNumber: searchRegex },
        { 'customerSnapshot.fullName': searchRegex },
        { 'customerSnapshot.phone': searchRegex },
        { 'customerSnapshot.customerCode': searchRegex }
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [invoices, total] = await Promise.all([
      InvoiceModel.find(filter)
        .sort({ issueDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'customerCode fullName email phone')
        .populate('membershipId', 'membershipNumber status startDate endDate'),
      InvoiceModel.countDocuments(filter)
    ]);

    return {
      invoices,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  /**
   * Authoritative customer billing & outstanding balance summary (excludes VOID invoices).
   */
  public static async getCustomerBillingSummary(
    tenantId: string | Types.ObjectId,
    customerId: string
  ) {
    if (!Types.ObjectId.isValid(customerId)) {
      throw new ValidationError('Invalid customer ID format.');
    }

    const tId = new Types.ObjectId(tenantId.toString());
    const cId = new Types.ObjectId(customerId);

    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId }).select('_id');
    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    const now = new Date();
    const [agg] = await InvoiceModel.aggregate([
      {
        $match: {
          tenantId: tId,
          customerId: cId,
          status: { $ne: InvoiceStatus.VOID }
        }
      },
      {
        $group: {
          _id: null,
          totalBilled: { $sum: '$totalAmount' },
          totalPaid: { $sum: '$paidAmount' },
          outstandingBalance: { $sum: '$outstandingBalance' },
          overdueBalance: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$status', InvoiceStatus.OVERDUE] },
                    {
                      $and: [
                        { $gt: ['$outstandingBalance', 0] },
                        { $lt: ['$dueDate', now] }
                      ]
                    }
                  ]
                },
                '$outstandingBalance',
                0
              ]
            }
          },
          invoiceCount: { $sum: 1 }
        }
      }
    ]);

    return {
      customerId: cId.toString(),
      totalBilled: agg?.totalBilled ?? 0,
      totalPaid: agg?.totalPaid ?? 0,
      outstandingBalance: agg?.outstandingBalance ?? 0,
      overdueBalance: agg?.overdueBalance ?? 0,
      invoiceCount: agg?.invoiceCount ?? 0
    };
  }

  /**
   * Void an invoice (safe audit-tracked voiding)
   */
  public static async voidInvoice(
    tenantId: string | Types.ObjectId,
    invoiceId: string,
    userId: Types.ObjectId,
    input: VoidInvoiceInput
  ): Promise<IInvoice> {
    const invoice = await this.getInvoiceById(tenantId, invoiceId);

    if (invoice.status === InvoiceStatus.VOID) {
      throw new ValidationError('Invoice is already voided.');
    }

    invoice.status = InvoiceStatus.VOID;
    invoice.voidDetails = {
      voidedAt: new Date(),
      reason: input.reason,
      voidedBy: userId
    };
    invoice.updatedBy = userId;

    await invoice.save();

    await CustomerPaymentRequestModel.updateMany(
      {
        tenantId: invoice.tenantId,
        invoiceId: invoice._id,
        status: {
          $nin: [PaymentRequestStatus.COMPLETED, PaymentRequestStatus.CANCELLED]
        }
      },
      {
        $set: {
          status: PaymentRequestStatus.CANCELLED,
          revokedAt: new Date(),
          revocationReason: 'Invoice voided',
          updatedBy: userId
        }
      }
    );

    void NotificationService.trigger({
      tenantId,
      category: NotificationCategory.INVOICE,
      eventType: 'INVOICE_VOIDED',
      priority: NotificationPriority.MEDIUM,
      title: `Invoice Voided: ${invoice.invoiceNumber}`,
      message: `Invoice ${invoice.invoiceNumber} for ${invoice.customerSnapshot.fullName} has been voided.`,
      actionUrl: '/invoices',
      entityType: 'Invoice',
      entityId: invoice._id.toString(),
      idempotencyKey: `inv_void_staff_${invoice._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT]
      }
    });

    return invoice;
  }

  /**
   * Render HTML invoice suitable for browser view or PDF rendering.
   */
  public static async renderInvoiceHtml(
    tenantId: string | Types.ObjectId,
    invoiceId: string
  ): Promise<string> {
    const invoice = await this.getInvoiceById(tenantId, invoiceId);

    const formatCurrency = (minorUnits: number) => {
      return (minorUnits / 100).toFixed(2);
    };

    const formatDate = (date: Date) => {
      return new Date(date).toLocaleDateString('en-IN', {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    };

    const lineItemRows = invoice.lineItems
      .map(
        (item) => `
        <tr>
          <td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${item.description}</td>
          <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: center;">${item.quantity}</td>
          <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right;">${invoice.currency} ${formatCurrency(item.unitPrice)}</td>
          <td style="padding: 10px; border-bottom: 1px solid #e2e8f0; text-align: right;">${invoice.currency} ${formatCurrency(item.totalPrice)}</td>
        </tr>`
      )
      .join('');

    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Invoice ${invoice.invoiceNumber}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1a202c; margin: 0; padding: 40px; }
    .invoice-card { max-width: 800px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 8px; padding: 32px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #edf2f7; padding-bottom: 20px; }
    .business-title { font-size: 24px; font-weight: bold; color: #2b6cb0; }
    .invoice-badge { display: inline-block; padding: 4px 12px; border-radius: 9999px; font-size: 12px; font-weight: 600; text-transform: uppercase; margin-top: 8px; }
    .badge-ISSUED { background-color: #ebf8ff; color: #2b6cb0; }
    .badge-PAID { background-color: #f0fff4; color: #2f855a; }
    .badge-VOID { background-color: #fff5f5; color: #c53030; }
    .meta-grid { display: flex; justify-content: space-between; margin-top: 24px; font-size: 14px; }
    .table { width: 100%; border-collapse: collapse; margin-top: 24px; font-size: 14px; }
    .table th { background: #f7fafc; padding: 10px; text-align: left; border-bottom: 2px solid #e2e8f0; color: #4a5568; }
    .summary-box { margin-top: 24px; margin-left: auto; width: 300px; font-size: 14px; }
    .summary-row { display: flex; justify-content: space-between; padding: 6px 0; }
    .summary-row.total { font-weight: bold; font-size: 16px; border-top: 2px solid #e2e8f0; padding-top: 10px; margin-top: 6px; }
    .footer { margin-top: 40px; text-align: center; font-size: 12px; color: #718096; border-top: 1px solid #edf2f7; padding-top: 16px; }
  </style>
</head>
<body>
  <div class="invoice-card">
    <div class="header">
      <div>
        <div class="business-title">${invoice.businessSnapshot.name}</div>
        <div style="color: #718096; font-size: 13px;">${invoice.businessSnapshot.category}</div>
      </div>
      <div style="text-align: right;">
        <h2 style="margin: 0; font-size: 20px;">INVOICE</h2>
        <div style="font-weight: 600; color: #4a5568;">#${invoice.invoiceNumber}</div>
        <div class="invoice-badge badge-${invoice.status}">${invoice.status}</div>
      </div>
    </div>

    <div class="meta-grid">
      <div>
        <div style="font-weight: 600; color: #4a5568; margin-bottom: 4px;">BILLED TO:</div>
        <div style="font-weight: bold;">${invoice.customerSnapshot.fullName}</div>
        <div>Code: ${invoice.customerSnapshot.customerCode}</div>
        <div>Phone: ${invoice.customerSnapshot.phone}</div>
        ${invoice.customerSnapshot.email ? `<div>Email: ${invoice.customerSnapshot.email}</div>` : ''}
      </div>
      <div style="text-align: right;">
        <div><strong>Issue Date:</strong> ${formatDate(invoice.issueDate)}</div>
        <div><strong>Due Date:</strong> ${formatDate(invoice.dueDate)}</div>
      </div>
    </div>

    <table class="table">
      <thead>
        <tr>
          <th>Description</th>
          <th style="text-align: center;">Qty</th>
          <th style="text-align: right;">Unit Price</th>
          <th style="text-align: right;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${lineItemRows}
      </tbody>
    </table>

    <div class="summary-box">
      <div class="summary-row">
        <span>Subtotal:</span>
        <span>${invoice.currency} ${formatCurrency(invoice.subtotal)}</span>
      </div>
      ${
        invoice.discountTotal > 0
          ? `<div class="summary-row" style="color: #c53030;">
              <span>Discount:</span>
              <span>-${invoice.currency} ${formatCurrency(invoice.discountTotal)}</span>
            </div>`
          : ''
      }
      ${
        invoice.taxTotal > 0
          ? `<div class="summary-row">
              <span>Tax:</span>
              <span>+${invoice.currency} ${formatCurrency(invoice.taxTotal)}</span>
            </div>`
          : ''
      }
      <div class="summary-row total">
        <span>Total Due:</span>
        <span>${invoice.currency} ${formatCurrency(invoice.totalAmount)}</span>
      </div>
    </div>

    ${
      invoice.status === InvoiceStatus.VOID && invoice.voidDetails
        ? `<div style="margin-top: 24px; padding: 12px; background: #fff5f5; border: 1px solid #feb2b2; border-radius: 6px; color: #c53030; font-size: 13px;">
            <strong>Voided on:</strong> ${formatDate(invoice.voidDetails.voidedAt)}<br/>
            <strong>Reason:</strong> ${invoice.voidDetails.reason}
          </div>`
        : ''
    }

    <div class="footer">
      Thank you for your business. For any queries, please reach out to ${invoice.businessSnapshot.name}.
    </div>
  </div>
</body>
</html>
    `.trim();
  }
}
