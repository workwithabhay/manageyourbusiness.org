import { Types } from 'mongoose';
import { MembershipPlanModel, IMembershipPlan } from './membershipPlan.model';
import { BranchModel } from '../branches/branch.model';
import {
  CreateMembershipPlanInput,
  UpdateMembershipPlanInput,
  MembershipPlanQueryInput
} from './membershipPlan.validation';
import { PlanStatus } from '../../shared/enums/membershipPlan.enum';
import { NotFoundError, ConflictError, ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export class MembershipPlanService {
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
   * Create a new membership plan
   */
  public static async createPlan(
    tenantId: string | Types.ObjectId,
    userId: Types.ObjectId,
    data: CreateMembershipPlanInput
  ): Promise<IMembershipPlan> {
    const tId = new Types.ObjectId(tenantId.toString());

    // Check name uniqueness within tenant
    const existingName = await MembershipPlanModel.findOne({
      tenantId: tId,
      name: { $regex: new RegExp(`^${data.name.trim()}$`, 'i') },
      status: { $ne: PlanStatus.ARCHIVED }
    });
    if (existingName) {
      throw new ConflictError(
        `A membership plan with the name '${data.name}' already exists.`,
        ErrorCodes.RESOURCE_CONFLICT
      );
    }

    // Check code uniqueness if provided
    if (data.code) {
      const codeUpper = data.code.trim().toUpperCase();
      const existingCode = await MembershipPlanModel.findOne({
        tenantId: tId,
        code: codeUpper,
        status: { $ne: PlanStatus.ARCHIVED }
      });
      if (existingCode) {
        throw new ConflictError(
          `A membership plan with the code '${data.code}' already exists.`,
          ErrorCodes.RESOURCE_CONFLICT
        );
      }
    }

    // Validate branches
    const branchObjectIds = await this.validateBranches(tId, data.applicableBranchIds || []);

    const plan = await MembershipPlanModel.create({
      ...data,
      code: data.code ? data.code.trim().toUpperCase() : undefined,
      category: data.category ? data.category.trim().toUpperCase() : undefined,
      applicableBranchIds: branchObjectIds,
      tenantId: tId,
      createdBy: userId,
      updatedBy: userId
    });

    return plan;
  }

  /**
   * Get plan by ID
   */
  public static async getPlanById(
    tenantId: string | Types.ObjectId,
    planId: string
  ): Promise<IMembershipPlan> {
    if (!Types.ObjectId.isValid(planId)) {
      throw new ValidationError('Invalid plan ID format.');
    }

    const plan = await MembershipPlanModel.findOne({
      _id: new Types.ObjectId(planId),
      tenantId: new Types.ObjectId(tenantId.toString())
    });

    if (!plan) {
      throw new NotFoundError('Membership plan not found.', ErrorCodes.PLAN_NOT_FOUND);
    }

    return plan;
  }

  /**
   * List plans with filtering and pagination
   */
  public static async listPlans(
    tenantId: string | Types.ObjectId,
    query: MembershipPlanQueryInput
  ) {
    const tId = new Types.ObjectId(tenantId.toString());
    const filter: Record<string, any> = { tenantId: tId };

    if (query.status) {
      filter.status = query.status;
    } else {
      // By default, exclude archived plans
      filter.status = { $ne: PlanStatus.ARCHIVED };
    }

    if (query.category) {
      filter.category = query.category.toUpperCase();
    }

    if (query.search) {
      const searchRegex = new RegExp(query.search.trim(), 'i');
      filter.$or = [{ name: searchRegex }, { code: searchRegex }, { description: searchRegex }];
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

    const [plans, total] = await Promise.all([
      MembershipPlanModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(query.limit)
        .populate('applicableBranchIds', 'name code city'),
      MembershipPlanModel.countDocuments(filter)
    ]);

    return {
      plans,
      pagination: {
        page: query.page,
        pageSize: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit) || 1
      }
    };
  }

  /**
   * Update an existing membership plan
   */
  public static async updatePlan(
    tenantId: string | Types.ObjectId,
    planId: string,
    userId: Types.ObjectId,
    data: UpdateMembershipPlanInput
  ): Promise<IMembershipPlan> {
    const tId = new Types.ObjectId(tenantId.toString());
    const plan = await this.getPlanById(tId, planId);

    if (plan.status === PlanStatus.ARCHIVED) {
      throw new ValidationError('Archived membership plans cannot be modified.');
    }

    // Name uniqueness check if changed
    if (data.name && data.name.trim().toLowerCase() !== plan.name.toLowerCase()) {
      const existingName = await MembershipPlanModel.findOne({
        _id: { $ne: plan._id },
        tenantId: tId,
        name: { $regex: new RegExp(`^${data.name.trim()}$`, 'i') },
        status: { $ne: PlanStatus.ARCHIVED }
      });
      if (existingName) {
        throw new ConflictError(
          `A membership plan with the name '${data.name}' already exists.`,
          ErrorCodes.RESOURCE_CONFLICT
        );
      }
    }

    // Code uniqueness check if changed
    if (data.code && data.code.trim().toUpperCase() !== plan.code) {
      const existingCode = await MembershipPlanModel.findOne({
        _id: { $ne: plan._id },
        tenantId: tId,
        code: data.code.trim().toUpperCase(),
        status: { $ne: PlanStatus.ARCHIVED }
      });
      if (existingCode) {
        throw new ConflictError(
          `A membership plan with the code '${data.code}' already exists.`,
          ErrorCodes.RESOURCE_CONFLICT
        );
      }
    }

    // Validate branches if provided
    let branchObjectIds: Types.ObjectId[] | undefined;
    if (data.applicableBranchIds) {
      branchObjectIds = await this.validateBranches(tId, data.applicableBranchIds);
    }

    Object.assign(plan, {
      ...data,
      ...(data.code ? { code: data.code.trim().toUpperCase() } : {}),
      ...(data.category ? { category: data.category.trim().toUpperCase() } : {}),
      ...(branchObjectIds !== undefined ? { applicableBranchIds: branchObjectIds } : {}),
      updatedBy: userId
    });

    await plan.save();
    return plan;
  }

  /**
   * Update plan status (ACTIVE, INACTIVE, ARCHIVED)
   */
  public static async updatePlanStatus(
    tenantId: string | Types.ObjectId,
    planId: string,
    userId: Types.ObjectId,
    status: PlanStatus
  ): Promise<IMembershipPlan> {
    const plan = await this.getPlanById(tenantId, planId);

    plan.status = status;
    plan.updatedBy = userId;
    await plan.save();

    return plan;
  }
}
