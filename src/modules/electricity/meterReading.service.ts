import { Types } from 'mongoose';
import { MeterReadingModel, IMeterReading } from './meterReading.model';
import { CustomerModel } from '../customers/customer.model';
import { InvoiceService } from '../invoices/invoice.service';
import { MeterReadingStatus } from '../../shared/enums/payment.enum';
import { InvoiceLineItemType } from '../../shared/enums/invoice.enum';
import { NotFoundError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';

export interface IRecordMeterReadingInput {
  branchId?: string | Types.ObjectId;
  customerId: string | Types.ObjectId;
  meterIdentifier: string;
  previousReading: number;
  currentReading: number;
  ratePerUnitPaise: number; // Integer paise
  currency?: string;
  readingDate?: Date;
  photoUrl?: string;
  notes?: string;
}

export interface IListMeterReadingsQuery {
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
    const cId = new Types.ObjectId(input.customerId.toString());

    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId });
    if (!customer) {
      throw new NotFoundError('Customer not found for this tenant.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    if (input.currentReading < input.previousReading) {
      throw new ValidationError(
        `Current reading (${input.currentReading}) cannot be less than previous reading (${input.previousReading}).`,
        ErrorCodes.METER_READING_INVALID
      );
    }

    if (!Number.isInteger(input.ratePerUnitPaise) || input.ratePerUnitPaise < 0) {
      throw new ValidationError(
        'Rate per unit must be a non-negative integer in paise.',
        ErrorCodes.METER_READING_INVALID
      );
    }

    const consumptionUnits = input.currentReading - input.previousReading;
    const totalAmountPaise = Math.round(consumptionUnits * input.ratePerUnitPaise);

    const reading = await MeterReadingModel.create({
      tenantId: tId,
      branchId: input.branchId ? new Types.ObjectId(input.branchId.toString()) : customer.branchId,
      customerId: cId,
      meterIdentifier: input.meterIdentifier.trim(),
      previousReading: input.previousReading,
      currentReading: input.currentReading,
      consumptionUnits,
      ratePerUnitPaise: input.ratePerUnitPaise,
      totalAmountPaise,
      currency: input.currency || 'INR',
      readingDate: input.readingDate ? new Date(input.readingDate) : new Date(),
      photoUrl: input.photoUrl,
      status: MeterReadingStatus.DRAFT,
      recordedBy: userId,
      notes: input.notes
    });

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
        invoiceId: { $exists: false }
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
        idempotencyKey: `meter_inv_${reading._id}`,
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
      MeterReadingModel.find(filter).sort({ readingDate: -1, createdAt: -1 }).skip(skip).limit(limit),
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

    const reading = await MeterReadingModel.findOne({ _id: rId, tenantId: tId });
    if (!reading) {
      throw new NotFoundError('Meter reading not found.', ErrorCodes.METER_READING_NOT_FOUND);
    }
    return reading;
  }
}

