import { Types } from 'mongoose';
import { CustomChargeModel, ICustomCharge } from './customCharge.model';
import { BranchModel } from '../branches/branch.model';
import {
  CreateCustomChargeInput,
  UpdateCustomChargeInput,
  CustomChargeQueryInput
} from './customCharge.validation';
import { CustomChargeStatus } from '../../shared/enums/customCharge.enum';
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
}
