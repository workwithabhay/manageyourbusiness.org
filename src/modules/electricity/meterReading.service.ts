import { Types } from 'mongoose';
import { MeterReadingModel, IMeterReading } from './meterReading.model';
import { ElectricityMeterModel, MeterStatus } from './meter.model';
import { CustomerModel } from '../customers/customer.model';
import { InvoiceModel } from '../invoices/invoice.model';
import { InvoiceService } from '../invoices/invoice.service';
import { MeterReadingStatus } from '../../shared/enums/payment.enum';
import { InvoiceLineItemType, InvoiceStatus } from '../../shared/enums/invoice.enum';
import { NotFoundError, ValidationError, ConflictError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';
import { NotificationService } from '../notifications/notification.service';
import { ManualUpiService } from '../payments/manualUpi.service';
import {
  NotificationCategory,
  NotificationPriority
} from '../notifications/notification.enums';
import { TenantRole } from '../../shared/enums/roles.enum';

export interface IRecordMeterReadingInput {
  meterId?: string | Types.ObjectId;
  branchId?: string | Types.ObjectId;
  customerId?: string | Types.ObjectId;
  meterIdentifier?: string;
  previousReading?: number;
  currentReading: number;
  ratePerUnitPaise?: number; // Integer paise
  currency?: string;
  readingDate?: Date;
  photoUrl?: string;
  notes?: string;
}

export interface IListMeterReadingsQuery {
  meterId?: string;
  customerId?: string;
  branchId?: string;
  meterIdentifier?: string;
  status?: MeterReadingStatus;
  startDate?: string;
  endDate?: string;
  page?: number;
  limit?: number;
}

export class MeterReadingService {
  /**
   * Record a new meter reading.
   */
  public static async recordReading(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: IRecordMeterReadingInput
  ): Promise<IMeterReading> {
    const tId = new Types.ObjectId(tenantId.toString());

    let effectiveCustomerId: Types.ObjectId;
    let effectiveBranchId: Types.ObjectId | undefined;
    let effectiveMeterId: Types.ObjectId | undefined;
    let effectiveIdentifier: string;
    let effectivePrevReading: number;
    let effectiveRatePaise: number;
    let effectiveFixedChargePaise = 0;

    if (input.meterId) {
      if (!Types.ObjectId.isValid(input.meterId.toString())) {
        throw new ValidationError('Invalid meter ID format.', ErrorCodes.METER_READING_INVALID);
      }
      const meter = await ElectricityMeterModel.findOne({
        _id: new Types.ObjectId(input.meterId.toString()),
        tenantId: tId
      });
      if (!meter) {
        throw new NotFoundError('Electricity meter not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      if (meter.status !== MeterStatus.ACTIVE) {
        throw new ValidationError('Cannot record reading for an inactive meter.', ErrorCodes.METER_READING_INVALID);
      }

      effectiveMeterId = meter._id;
      effectiveCustomerId = meter.customerId;
      effectiveBranchId = meter.branchId;
      effectiveIdentifier = meter.meterIdentifier;
      effectiveRatePaise = meter.ratePerUnitPaise;
      effectiveFixedChargePaise = meter.fixedChargePaise || 0;
      effectivePrevReading = meter.lastReading;

      if (input.previousReading !== undefined && input.previousReading !== meter.lastReading) {
        throw new ValidationError(
          `Previous reading (${input.previousReading}) must match the meter's preceding reading (${meter.lastReading}).`,
          ErrorCodes.METER_READING_INVALID
        );
      }

      const targetDate = input.readingDate ? new Date(input.readingDate) : new Date();
      const dayStart = new Date(targetDate);
      dayStart.setUTCHours(0, 0, 0, 0);
      const dayEnd = new Date(targetDate);
      dayEnd.setUTCHours(23, 59, 59, 999);

      const duplicate = await MeterReadingModel.findOne({
        tenantId: tId,
        meterId: meter._id,
        readingDate: { $gte: dayStart, $lte: dayEnd }
      });
      if (duplicate) {
        throw new ConflictError(
          `A reading for meter '${meter.meterIdentifier}' already exists for this billing date.`,
          ErrorCodes.RESOURCE_CONFLICT
        );
      }
    } else {
      effectiveCustomerId = new Types.ObjectId(input.customerId!.toString());
      const customer = await CustomerModel.findOne({ _id: effectiveCustomerId, tenantId: tId });
      if (!customer) {
        throw new NotFoundError('Customer not found for this tenant.', ErrorCodes.CUSTOMER_NOT_FOUND);
      }
      effectiveBranchId = input.branchId
        ? new Types.ObjectId(input.branchId.toString())
        : customer.branchId;
      effectiveIdentifier = input.meterIdentifier!.trim();
      effectivePrevReading = input.previousReading!;
      effectiveRatePaise = input.ratePerUnitPaise!;
    }

    if (input.currentReading < effectivePrevReading) {
      throw new ValidationError(
        `Current reading (${input.currentReading}) cannot be less than previous reading (${effectivePrevReading}).`,
        ErrorCodes.METER_READING_INVALID
      );
    }

    if (!Number.isInteger(effectiveRatePaise) || effectiveRatePaise < 0) {
      throw new ValidationError(
        'Rate per unit must be a non-negative integer in paise.',
        ErrorCodes.METER_READING_INVALID
      );
    }

    const consumptionUnits = input.currentReading - effectivePrevReading;
    const totalAmountPaise = Math.round(consumptionUnits * effectiveRatePaise) + effectiveFixedChargePaise;

    const reading = await MeterReadingModel.create({
      tenantId: tId,
      branchId: effectiveBranchId,
      customerId: effectiveCustomerId,
      meterId: effectiveMeterId,
      meterIdentifier: effectiveIdentifier,
      previousReading: effectivePrevReading,
      currentReading: input.currentReading,
      consumptionUnits,
      ratePerUnitPaise: effectiveRatePaise,
      fixedChargePaise: effectiveFixedChargePaise,
      totalAmountPaise,
      currency: input.currency || 'INR',
      readingDate: input.readingDate ? new Date(input.readingDate) : new Date(),
      photoUrl: input.photoUrl,
      status: MeterReadingStatus.DRAFT,
      recordedBy: userId,
      notes: input.notes
    });

    if (effectiveMeterId) {
      await ElectricityMeterModel.updateOne(
        { _id: effectiveMeterId, tenantId: tId },
        { $set: { lastReading: input.currentReading, updatedBy: userId } }
      );
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'METER_READING_RECORDED',
      resourceType: 'MeterReading',
      resourceId: reading._id.toString(),
      metadata: {
        meterIdentifier: reading.meterIdentifier,
        consumptionUnits,
        totalAmountPaise
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: reading.branchId,
      category: NotificationCategory.ELECTRICITY,
      eventType: 'ELECTRICITY_READING_RECORDED',
      priority: NotificationPriority.LOW,
      title: `Meter Reading Recorded: ${reading.meterIdentifier}`,
      message: `${reading.consumptionUnits} units recorded (${NotificationService.formatInrFromPaise(reading.totalAmountPaise)}) for meter ${reading.meterIdentifier}.`,
      actionUrl: '/electricity',
      entityType: 'MeterReading',
      entityId: reading._id.toString(),
      idempotencyKey: `meter_rec_${reading._id.toString()}`,
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER, TenantRole.ACCOUNTANT]
      }
    });

    return reading;
  }

  /**
   * Confirm a draft meter reading.
   */
  public static async confirmReading(
    tenantId: string | Types.ObjectId,
    readingId: string | Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<IMeterReading> {
    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(readingId.toString());

    const reading = await MeterReadingModel.findOne({ _id: rId, tenantId: tId });
    if (!reading) {
      throw new NotFoundError('Meter reading not found.', ErrorCodes.METER_READING_NOT_FOUND);
    }

    if (reading.status === MeterReadingStatus.INVOICED) {
      throw new ValidationError(
        'Cannot modify an already invoiced meter reading.',
        ErrorCodes.METER_READING_ALREADY_INVOICED
      );
    }

    reading.status = MeterReadingStatus.CONFIRMED;
    reading.confirmedBy = userId;
    reading.confirmedAt = new Date();
    await reading.save();

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'METER_READING_CONFIRMED',
      resourceType: 'MeterReading',
      resourceId: reading._id.toString(),
      metadata: {
        meterIdentifier: reading.meterIdentifier,
        consumptionUnits: reading.consumptionUnits
      }
    });

    return reading;
  }

  /**
   * Convert a meter reading into an official customer invoice.
   */
  public static async generateInvoiceForReading(
    tenantId: string | Types.ObjectId,
    readingId: string | Types.ObjectId,
    userId: Types.ObjectId
  ): Promise<{ reading: IMeterReading; invoice: any }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(readingId.toString());

    // Concurrency guard: Atomically lock meter reading against duplicate conversion
    const reading = await MeterReadingModel.findOneAndUpdate(
      {
        _id: rId,
        tenantId: tId,
        status: { $ne: MeterReadingStatus.INVOICED },
        $or: [{ invoiceId: { $exists: false } }, { invoiceId: null }]
      },
      {
        $set: { status: MeterReadingStatus.INVOICED }
      },
      { new: true }
    );

    if (!reading) {
      throw new ValidationError(
        'This meter reading has already been converted into an invoice.',
        ErrorCodes.METER_READING_ALREADY_INVOICED
      );
    }

    const rateInRupees = (reading.ratePerUnitPaise / 100).toFixed(2);
    const invoiceDescription = `Electricity Charges (${reading.meterIdentifier}: ${reading.previousReading} -> ${reading.currentReading} = ${reading.consumptionUnits} units @ ₹${rateInRupees}/unit)`;

    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 7); // Default 7 day payment term

    let invoice;
    try {
      invoice = await InvoiceService.createInvoice(tId, {
        customerId: reading.customerId,
        issueDate: new Date(),
        dueDate,
        idempotencyKey: `meter_inv_${reading._id}_v${reading.correctionHistory?.length || 0}`,
        lineItems: [
          {
            description: invoiceDescription,
            type: InvoiceLineItemType.CUSTOM_CHARGE,
            quantity: 1,
            unitPrice: reading.totalAmountPaise,
            totalPrice: reading.totalAmountPaise,
            currency: reading.currency
          }
        ],
        subtotal: reading.totalAmountPaise,
        totalAmount: reading.totalAmountPaise,
        currency: reading.currency,
        createdBy: userId
      });

      reading.invoiceId = invoice._id;
      if (!reading.confirmedAt) {
        reading.confirmedBy = userId;
        reading.confirmedAt = new Date();
      }
      await reading.save();
    } catch (err) {
      // Rollback status if invoice creation failed
      await MeterReadingModel.updateOne(
        { _id: rId },
        { $set: { status: MeterReadingStatus.CONFIRMED }, $unset: { invoiceId: 1 } }
      );
      throw err;
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'METER_READING_INVOICED',
      resourceType: 'MeterReading',
      resourceId: reading._id.toString(),
      metadata: {
        invoiceId: invoice._id.toString(),
        invoiceNumber: invoice.invoiceNumber,
        totalAmountPaise: reading.totalAmountPaise
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: reading.branchId,
      category: NotificationCategory.ELECTRICITY,
      eventType: 'ELECTRICITY_INVOICE_GENERATED',
      priority: NotificationPriority.MEDIUM,
      title: `Electricity Invoice Generated: ${invoice.invoiceNumber}`,
      message: `Electricity invoice ${invoice.invoiceNumber} (${NotificationService.formatInrFromPaise(reading.totalAmountPaise)}) issued for ${reading.meterIdentifier}.`,
      actionUrl: '/electricity',
      entityType: 'Invoice',
      entityId: invoice._id.toString(),
      idempotencyKey: `meter_inv_cust_${reading._id.toString()}`,
      target: { type: 'CUSTOMER', customerId: reading.customerId }
    });

    if (invoice.outstandingBalance > 0) {
      void ManualUpiService.autoTriggerForInvoice({
        tenantId: tId,
        branchId: reading.branchId,
        invoiceId: invoice._id,
        actorId: userId,
        isMembership: false
      });
    }

    return { reading, invoice };
  }

  /**
   * List meter readings with filtering and pagination.
   */
  public static async listReadings(
    tenantId: string | Types.ObjectId,
    query: IListMeterReadingsQuery
  ): Promise<{ data: IMeterReading[]; total: number; page: number; limit: number; totalPages: number }> {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: any = { tenantId: tId };

    if (query.meterId) {
      filter.meterId = new Types.ObjectId(query.meterId);
    }
    if (query.customerId) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }
    if (query.meterIdentifier) {
      filter.meterIdentifier = new RegExp(query.meterIdentifier, 'i');
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.startDate || query.endDate) {
      filter.readingDate = {};
      if (query.startDate) filter.readingDate.$gte = new Date(query.startDate);
      if (query.endDate) filter.readingDate.$lte = new Date(query.endDate);
    }

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;

    const [data, total] = await Promise.all([
      MeterReadingModel.find(filter)
        .sort({ readingDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('customerId', 'customerCode fullName phone')
        .populate('branchId', 'name')
        .populate('invoiceId', 'invoiceNumber status totalAmount paidAmount outstandingBalance'),
      MeterReadingModel.countDocuments(filter)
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
   * Get single meter reading by ID.
   */
  public static async getReadingById(
    tenantId: string | Types.ObjectId,
    readingId: string | Types.ObjectId
  ): Promise<IMeterReading> {
    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(readingId.toString());

    const reading = await MeterReadingModel.findOne({ _id: rId, tenantId: tId })
      .populate('customerId', 'customerCode fullName phone')
      .populate('branchId', 'name')
      .populate('invoiceId', 'invoiceNumber status totalAmount paidAmount outstandingBalance');
    if (!reading) {
      throw new NotFoundError('Meter reading not found.', ErrorCodes.METER_READING_NOT_FOUND);
    }
    return reading;
  }

  /**
   * Audited reading correction. Protects paid/partially-paid invoices.
   */
  public static async correctReading(
    tenantId: string | Types.ObjectId,
    readingId: string,
    userId: Types.ObjectId,
    input: { previousReading?: number; currentReading: number; reason: string }
  ): Promise<IMeterReading> {
    if (!Types.ObjectId.isValid(readingId)) {
      throw new ValidationError('Invalid reading ID format.');
    }

    const tId = new Types.ObjectId(tenantId.toString());
    const rId = new Types.ObjectId(readingId);

    const reading = await MeterReadingModel.findOne({ _id: rId, tenantId: tId });
    if (!reading) {
      throw new NotFoundError('Meter reading not found.', ErrorCodes.METER_READING_NOT_FOUND);
    }

    const nextPrev = input.previousReading ?? reading.previousReading;
    if (input.currentReading < nextPrev) {
      throw new ValidationError(
        `Current reading (${input.currentReading}) cannot be less than previous reading (${nextPrev}).`,
        ErrorCodes.METER_READING_INVALID
      );
    }

    if (reading.status === MeterReadingStatus.INVOICED && reading.invoiceId) {
      const invoice = await InvoiceModel.findOne({ _id: reading.invoiceId, tenantId: tId });
      if (invoice && invoice.status !== InvoiceStatus.VOID) {
        if (
          invoice.paidAmount > 0 ||
          invoice.status === InvoiceStatus.PAID ||
          invoice.status === InvoiceStatus.PARTIALLY_PAID
        ) {
          throw new ValidationError(
            'Cannot correct a reading whose invoice has already received payments. Process a refund first.'
          );
        }
        // Safe audited void of unpaid invoice before resetting reading to CONFIRMED
        await InvoiceService.voidInvoice(tId, invoice._id.toString(), userId, {
          reason: `Meter reading corrected: ${input.reason}`
        });
      }
      reading.invoiceId = undefined;
      reading.status = MeterReadingStatus.CONFIRMED;
    }

    const origPrev = reading.previousReading;
    const origCurr = reading.currentReading;

    reading.correctionHistory.push({
      previousReading: origPrev,
      currentReading: origCurr,
      correctedPreviousReading: nextPrev,
      correctedCurrentReading: input.currentReading,
      reason: input.reason,
      correctedBy: userId,
      correctedAt: new Date()
    });

    reading.previousReading = nextPrev;
    reading.currentReading = input.currentReading;
    reading.consumptionUnits = input.currentReading - nextPrev;
    reading.totalAmountPaise =
      Math.round(reading.consumptionUnits * reading.ratePerUnitPaise) +
      (reading.fixedChargePaise || 0);

    await reading.save();

    if (reading.meterId) {
      await ElectricityMeterModel.updateOne(
        { _id: reading.meterId, tenantId: tId },
        { $set: { lastReading: input.currentReading, updatedBy: userId } }
      );
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'METER_READING_CORRECTED',
      resourceType: 'MeterReading',
      resourceId: reading._id.toString(),
      metadata: {
        origPrev,
        origCurr,
        correctedPrev: nextPrev,
        correctedCurr: input.currentReading,
        reason: input.reason
      }
    });

    void NotificationService.trigger({
      tenantId: tId,
      branchId: reading.branchId,
      category: NotificationCategory.ELECTRICITY,
      eventType: 'ELECTRICITY_READING_CORRECTED',
      priority: NotificationPriority.MEDIUM,
      title: `Meter Reading Corrected: ${reading.meterIdentifier}`,
      message: `Reading for ${reading.meterIdentifier} was adjusted to ${reading.consumptionUnits} units (${NotificationService.formatInrFromPaise(reading.totalAmountPaise)}).`,
      actionUrl: '/electricity',
      entityType: 'MeterReading',
      entityId: reading._id.toString(),
      target: {
        type: 'TENANT_STAFF',
        roles: [TenantRole.OWNER, TenantRole.ADMIN, TenantRole.MANAGER]
      }
    });

    return reading;
  }

  /**
   * Real MongoDB aggregation for Electricity Meter & Utility Billing analytics.
   */
  public static async getAnalytics(tenantId: string | Types.ObjectId) {
    const tId = new Types.ObjectId(tenantId.toString());

    const [
      totalMeters,
      activeMeters,
      awaitingConfirmationCount,
      invoicedReadings,
      consumptionAgg
    ] = await Promise.all([
      ElectricityMeterModel.countDocuments({ tenantId: tId }),
      ElectricityMeterModel.countDocuments({ tenantId: tId, status: MeterStatus.ACTIVE }),
      MeterReadingModel.countDocuments({ tenantId: tId, status: MeterReadingStatus.DRAFT }),
      MeterReadingModel.find({
        tenantId: tId,
        status: MeterReadingStatus.INVOICED,
        invoiceId: { $exists: true }
      })
        .select('invoiceId')
        .lean(),
      MeterReadingModel.aggregate([
        { $match: { tenantId: tId } },
        {
          $group: {
            _id: null,
            totalConsumptionUnits: { $sum: '$consumptionUnits' },
            totalReadingsCount: { $sum: 1 }
          }
        }
      ])
    ]);

    const invoiceIds = invoicedReadings.map((r) => r.invoiceId).filter(Boolean);
    let totalBilledPaise = 0;
    let totalOutstandingPaise = 0;
    let billsGeneratedCount = 0;

    if (invoiceIds.length > 0) {
      const [invAgg] = await InvoiceModel.aggregate([
        {
          $match: {
            tenantId: tId,
            _id: { $in: invoiceIds },
            status: { $ne: InvoiceStatus.VOID }
          }
        },
        {
          $group: {
            _id: null,
            totalBilledPaise: { $sum: '$totalAmount' },
            totalOutstandingPaise: { $sum: '$outstandingBalance' },
            billsGeneratedCount: { $sum: 1 }
          }
        }
      ]);
      totalBilledPaise = invAgg?.totalBilledPaise ?? 0;
      totalOutstandingPaise = invAgg?.totalOutstandingPaise ?? 0;
      billsGeneratedCount = invAgg?.billsGeneratedCount ?? 0;
    }

    return {
      totalMeters,
      activeMeters,
      awaitingConfirmationCount,
      billsGeneratedCount,
      totalConsumptionUnits: consumptionAgg[0]?.totalConsumptionUnits ?? 0,
      totalReadingsCount: consumptionAgg[0]?.totalReadingsCount ?? 0,
      totalBilledPaise,
      totalOutstandingPaise
    };
  }
}

