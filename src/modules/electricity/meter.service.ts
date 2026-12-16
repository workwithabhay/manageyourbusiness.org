import { Types } from 'mongoose';
import { ElectricityMeterModel, IElectricityMeter, MeterStatus } from './meter.model';
import { MeterReadingModel } from './meterReading.model';
import { CustomerModel } from '../customers/customer.model';
import { BranchModel } from '../branches/branch.model';
import { CreateMeterInput, UpdateMeterInput, ListMetersQueryInput } from './meter.validation';
import { NotFoundError, ConflictError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuditService } from '../../shared/audit/audit.service';

export class MeterService {
  public static async registerMeter(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: CreateMeterInput
  ): Promise<IElectricityMeter> {
    const tId = new Types.ObjectId(tenantId.toString());
    const cId = new Types.ObjectId(input.customerId);

    const customer = await CustomerModel.findOne({ _id: cId, tenantId: tId });
    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }

    let branchId = customer.branchId;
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

    const normalizedIdentifier = input.meterIdentifier.trim().toUpperCase();
    const existing = await ElectricityMeterModel.findOne({
      tenantId: tId,
      meterIdentifier: normalizedIdentifier
    });
    if (existing) {
      throw new ConflictError(
        `A meter with identifier '${normalizedIdentifier}' already exists.`,
        ErrorCodes.RESOURCE_CONFLICT
      );
    }

    const meter = await ElectricityMeterModel.create({
      tenantId: tId,
      branchId,
      customerId: cId,
      meterIdentifier: normalizedIdentifier,
      meterType: input.meterType,
      unitLabel: input.unitLabel,
      installationDate: input.installationDate || new Date(),
      initialReading: input.initialReading,
      lastReading: input.initialReading,
      ratePerUnitPaise: input.ratePerUnitPaise,
      fixedChargePaise: input.fixedChargePaise ?? 0,
      currency: 'INR',
      status: MeterStatus.ACTIVE,
      notes: input.notes,
      createdBy: userId,
      updatedBy: userId
    });

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'ELECTRICITY_METER_REGISTERED',
      resourceType: 'ElectricityMeter',
      resourceId: meter._id.toString(),
      metadata: {
        meterIdentifier: meter.meterIdentifier,
        customerId: cId.toString(),
        ratePerUnitPaise: meter.ratePerUnitPaise
      }
    });

    return meter;
  }

  public static async listMeters(
    tenantId: string | Types.ObjectId,
    query: ListMetersQueryInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    if (query.customerId) {
      filter.customerId = new Types.ObjectId(query.customerId);
    }
    if (query.branchId) {
      filter.branchId = new Types.ObjectId(query.branchId);
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.search) {
      const rx = new RegExp(query.search.trim(), 'i');
      filter.$or = [{ meterIdentifier: rx }, { unitLabel: rx }];
    }

    const skip = (query.page - 1) * query.limit;

    const [meters, total] = await Promise.all([
      ElectricityMeterModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('customerId', 'customerCode fullName phone status')
        .populate('branchId', 'name'),
      ElectricityMeterModel.countDocuments(filter)
    ]);

    return {
      meters,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  public static async getMeterById(
    tenantId: string | Types.ObjectId,
    meterId: string
  ): Promise<IElectricityMeter> {
    if (!Types.ObjectId.isValid(meterId)) {
      throw new ValidationError('Invalid meter ID format.');
    }
    const meter = await ElectricityMeterModel.findOne({
      _id: new Types.ObjectId(meterId),
      tenantId: new Types.ObjectId(tenantId.toString())
    })
      .populate('customerId', 'customerCode fullName phone status')
      .populate('branchId', 'name');

    if (!meter) {
      throw new NotFoundError('Electricity meter not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }
    return meter;
  }

  public static async updateMeter(
    tenantId: string | Types.ObjectId,
    meterId: string,
    userId: Types.ObjectId,
    input: UpdateMeterInput
  ): Promise<IElectricityMeter> {
    const tId = new Types.ObjectId(tenantId.toString());
    const meter = await ElectricityMeterModel.findOne({
      _id: new Types.ObjectId(meterId),
      tenantId: tId
    });
    if (!meter) {
      throw new NotFoundError('Electricity meter not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }

    if (input.customerId && input.customerId !== meter.customerId.toString()) {
      const hasReadings = await MeterReadingModel.exists({
        tenantId: tId,
        $or: [{ meterId: meter._id }, { meterIdentifier: meter.meterIdentifier }]
      });
      if (hasReadings) {
        throw new ValidationError(
          'Cannot reassign meter to another customer after readings have been recorded.'
        );
      }
      const customer = await CustomerModel.findOne({
        _id: new Types.ObjectId(input.customerId),
        tenantId: tId
      });
      if (!customer) {
        throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
      }
      meter.customerId = customer._id;
    }

    if (input.branchId) {
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(input.branchId),
        tenantId: tId
      });
      if (!branch) {
        throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      meter.branchId = branch._id;
    }

    if (input.meterType !== undefined) meter.meterType = input.meterType;
    if (input.unitLabel !== undefined) meter.unitLabel = input.unitLabel;
    if (input.ratePerUnitPaise !== undefined) meter.ratePerUnitPaise = input.ratePerUnitPaise;
    if (input.fixedChargePaise !== undefined) meter.fixedChargePaise = input.fixedChargePaise;
    if (input.notes !== undefined) meter.notes = input.notes;
    meter.updatedBy = userId;

    await meter.save();
    return meter;
  }

  public static async updateMeterStatus(
    tenantId: string | Types.ObjectId,
    meterId: string,
    userId: Types.ObjectId,
    status: MeterStatus
  ): Promise<IElectricityMeter> {
    if (!Types.ObjectId.isValid(meterId)) {
      throw new ValidationError('Invalid meter ID format.');
    }
    const meter = await ElectricityMeterModel.findOne({
      _id: new Types.ObjectId(meterId),
      tenantId: new Types.ObjectId(tenantId.toString())
    });
    if (!meter) {
      throw new NotFoundError('Electricity meter not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }
    meter.status = status;
    meter.updatedBy = userId;
    await meter.save();
    return meter;
  }
}

