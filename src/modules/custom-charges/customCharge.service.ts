import { Types } from 'mongoose';
import { CustomChargeModel, ICustomCharge } from './customCharge.model';
import { BranchModel } from '../branches/branch.model';
import { CustomerModel } from '../customers/customer.model';
import { InvoiceModel } from '../invoices/invoice.model';
import { InvoiceService } from '../invoices/invoice.service';
import { PricingCalculationService } from '../customer-memberships/pricingCalculation.service';
import { DateArithmetic } from '../../shared/utils/dateArithmetic';
import { AuditService } from '../../shared/audit/audit.service';
import { ManualUpiService } from '../payments/manualUpi.service';
import {
  CreateCustomChargeInput,
  UpdateCustomChargeInput,
  CustomChargeQueryInput,
  AssignCustomChargeInput
} from './customCharge.validation';
import { CustomChargeStatus } from '../../shared/enums/customCharge.enum';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';
import { InvoiceLineItemType } from '../../shared/enums/invoice.enum';
import { NotFoundError, ConflictError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export class CustomChargeService {
  /**
   * Validate that all branch IDs belong to this tenant
   */
  private static async validateBranches(tenantId: Types.ObjectId, branchIds: string[]): Promise<Types.ObjectId[]> {
    if (!branchIds || branchIds.length === 0) return [];

    const objectIds = branchIds.map((id) => new Types.ObjectId(id));
    const count = await BranchModel.countDocuments({
      _id: { $in: objectIds },
      tenantId
    });

    if (count !== branchIds.length) {
      throw new ValidationError('One or more branch IDs are invalid or do not belong to this tenant.', {
        field: 'applicableBranchIds'
      });
    }

    return objectIds;
  }

  /**
   * Create custom charge
   */
  public static async createCharge(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    data: CreateCustomChargeInput
  ): Promise<ICustomCharge> {
    const tId = new Types.ObjectId(tenantId.toString());

    const existing = await CustomChargeModel.findOne({
      tenantId: tId,
      name: { $regex: new RegExp(`^${data.name.trim()}$`, 'i') }
    });

    if (existing) {
      throw new ConflictError(
        `A custom charge with the name '${data.name}' already exists.`,
        ErrorCodes.RESOURCE_CONFLICT
      );
    }

    const branchObjectIds = await this.validateBranches(tId, data.applicableBranchIds || []);

    const charge = await CustomChargeModel.create({
      ...data,
      applicableBranchIds: branchObjectIds,
      tenantId: tId,
      createdBy: userId,
      updatedBy: userId
    });

    return charge;
  }

  /**
   * Get charge by ID
   */
  public static async getChargeById(
    tenantId: string | Types.ObjectId,
    chargeId: string
  ): Promise<ICustomCharge> {
    if (!Types.ObjectId.isValid(chargeId)) {
      throw new ValidationError('Invalid custom charge ID format.');
    }

    const charge = await CustomChargeModel.findOne({
      _id: new Types.ObjectId(chargeId),
      tenantId: new Types.ObjectId(tenantId.toString())
    });

    if (!charge) {
      throw new NotFoundError('Custom charge not found.', ErrorCodes.CHARGE_NOT_FOUND);
    }

    return charge;
  }

  /**
   * List charges with filtering and pagination
   */
  public static async listCharges(
    tenantId: string | Types.ObjectId,
    query: CustomChargeQueryInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    if (query.status) {
      filter.status = query.status;
    }
    if (query.type) {
      filter.type = query.type;
    }
    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [{ name: searchRegex }, { description: searchRegex }];
    }
    if (query.branchId) {
      const branchObjId = new Types.ObjectId(query.branchId);
      filter.$or = [
        ...(filter.$or || []),
        { applicableBranchIds: { $size: 0 } },
        { applicableBranchIds: branchObjId }
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [charges, total] = await Promise.all([
      CustomChargeModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('applicableBranchIds', 'name code city'),
      CustomChargeModel.countDocuments(filter)
    ]);

    return {
      charges,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  /**
   * Update custom charge
   */
  public static async updateCharge(
    tenantId: string | Types.ObjectId,
    chargeId: string,
    userId: Types.ObjectId,
    data: UpdateCustomChargeInput
  ): Promise<ICustomCharge> {
    const tId = new Types.ObjectId(tenantId.toString());
    const charge = await this.getChargeById(tId, chargeId);

    if (data.name && data.name.trim().toLowerCase() !== charge.name.toLowerCase()) {
      const existing = await CustomChargeModel.findOne({
        _id: { $ne: charge._id },
        tenantId: tId,
        name: { $regex: new RegExp(`^${data.name.trim()}$`, 'i') }
      });
      if (existing) {
        throw new ConflictError(
          `A custom charge with the name '${data.name}' already exists.`,
          ErrorCodes.RESOURCE_CONFLICT
        );
      }
    }

    let branchObjectIds: Types.ObjectId[] | undefined;
    if (data.applicableBranchIds) {
      branchObjectIds = await this.validateBranches(tId, data.applicableBranchIds);
    }

    Object.assign(charge, {
      ...data,
      ...(branchObjectIds !== undefined ? { applicableBranchIds: branchObjectIds } : {}),
      updatedBy: userId
    });

    await charge.save();
    return charge;
  }

  /**
   * Deactivate custom charge
   */
  public static async deactivateCharge(
    tenantId: string | Types.ObjectId,
    chargeId: string,
    userId: Types.ObjectId
  ): Promise<ICustomCharge> {
    const charge = await this.getChargeById(tenantId, chargeId);
    charge.status = CustomChargeStatus.INACTIVE;
    charge.updatedBy = userId;
    await charge.save();
    return charge;
  }

  /**
   * Assign a custom charge template (or ad-hoc one-time charge) to a customer and generate an invoice.
   */
  public static async assignChargeToCustomer(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    input: AssignCustomChargeInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());

    if (input.idempotencyKey) {
      const existing = await InvoiceModel.findOne({
        tenantId: tId,
        idempotencyKey: input.idempotencyKey
      });
      if (existing) {
        return { invoice: existing, isIdempotentReplay: true };
      }
    }

    const customer = await CustomerModel.findOne({
      _id: new Types.ObjectId(input.customerId),
      tenantId: tId
    });
    if (!customer) {
      throw new NotFoundError('Customer not found.', ErrorCodes.CUSTOMER_NOT_FOUND);
    }
    if (customer.status !== CustomerStatus.ACTIVE) {
      throw new ValidationError(`Cannot assign charge to customer with status '${customer.status}'.`);
    }

    let effectiveBranchId = customer.branchId;
    if (input.branchId) {
      const branch = await BranchModel.findOne({
        _id: new Types.ObjectId(input.branchId),
        tenantId: tId
      });
      if (!branch) {
        throw new NotFoundError('Branch not found.', ErrorCodes.RESOURCE_NOT_FOUND);
      }
      effectiveBranchId = branch._id;
    }

    let description: string;
    let unitPrice: number;
    let currency = 'INR';
    let chargeRefId: string | undefined;

    if (input.chargeId) {
      const charge = await this.getChargeById(tId, input.chargeId);
      if (charge.status !== CustomChargeStatus.ACTIVE) {
        throw new ValidationError(`Custom charge '${charge.name}' is not active.`);
      }
      if (
        charge.applicableBranchIds &&
        charge.applicableBranchIds.length > 0 &&
        (!effectiveBranchId || !charge.applicableBranchIds.some((id) => id.equals(effectiveBranchId)))
      ) {
        throw new ValidationError(
          `Custom charge '${charge.name}' is not applicable to the selected branch.`,
          { field: 'branchId' }
        );
      }
      description = charge.name;
      unitPrice = charge.amount;
      currency = charge.currency || 'INR';
      chargeRefId = charge._id.toString();
    } else {
      description = input.customName!.trim();
      unitPrice = input.amount!;
    }

    const quantity = input.quantity || 1;
    const subtotal = unitPrice * quantity;
    const pricing = PricingCalculationService.calculate({
      basePrice: subtotal,
      customCharges: [],
      discount: input.discount,
      currency
    });

    const issueDate = new Date();
    const dueDate = input.dueDate || DateArithmetic.calculateDueDate(issueDate, 7);

    let invoice;
    try {
      invoice = await InvoiceService.createInvoice(tId, {
        customerId: customer._id,
        issueDate,
        dueDate,
        lineItems: [
          {
            description: input.notes ? `${description} (${input.notes})` : description,
            type: InvoiceLineItemType.CUSTOM_CHARGE,
            quantity,
            unitPrice,
            totalPrice: subtotal,
            currency
          }
        ],
        subtotal: pricing.subtotal,
        discountTotal: pricing.discountAmount,
        taxTotal: pricing.taxAmount,
        totalAmount: pricing.totalAmount,
        currency,
        idempotencyKey: input.idempotencyKey,
        createdBy: userId
      });
    } catch (err: any) {
      if (err?.code === 11000 && input.idempotencyKey) {
        const existing = await InvoiceModel.findOne({
          tenantId: tId,
          idempotencyKey: input.idempotencyKey
        });
        if (existing) {
          return { invoice: existing, isIdempotentReplay: true };
        }
      }
      throw err;
    }

    await AuditService.log({
      actorId: userId,
      actorType: 'USER',
      tenantId: tId,
      action: 'CUSTOM_CHARGE_ASSIGNED',
      resourceType: 'Invoice',
      resourceId: invoice._id.toString(),
      metadata: {
        customerId: customer._id.toString(),
        chargeId: chargeRefId,
        invoiceNumber: invoice.invoiceNumber,
        totalAmount: invoice.totalAmount
      }
    });

    if (invoice.outstandingBalance > 0) {
      void ManualUpiService.autoTriggerForInvoice({
        tenantId: tId,
        branchId: effectiveBranchId,
        invoiceId: invoice._id,
        actorId: userId,
        isMembership: false
      });
    }

    return { invoice, isIdempotentReplay: false };
  }
}
