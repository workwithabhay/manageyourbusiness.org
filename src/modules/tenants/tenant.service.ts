import { Types } from 'mongoose';
import { ITenant, TenantModel } from './tenant.model';
import { BranchModel, IBranch } from '../branches/branch.model';
import { TenantMembershipModel } from './tenantMembership.model';
import { UserModel } from '../users/user.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { NotFoundError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { UpdateBusinessProfileInput } from './tenant.validation';
import { AuditService } from '../../shared/audit/audit.service';

export class TenantService {
  /**
   * Retrieves business profile scoped strictly to tenantId
   */
  public static async getBusinessProfile(tenantId: string | Types.ObjectId) {
    const tenant = await TenantModel.findById(tenantId);
    if (!tenant) {
      throw new NotFoundError('Business account not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    const owner = await UserModel.findById(tenant.ownerUserId).select(
      'name email phone status'
    );
    const branches = await BranchModel.find({ tenantId: tenant._id, status: 'ACTIVE' });

    return {
      id: tenant._id,
      name: tenant.name,
      slug: tenant.slug,
      category: tenant.category,
      status: tenant.status,
      address: tenant.address,
      logoUrl: tenant.logoUrl,
      description: tenant.description,
      owner,
      branches,
      createdAt: tenant.createdAt,
      updatedAt: tenant.updatedAt
    };
  }

  /**
   * Updates business profile with strict tenant scoping
   */
  public static async updateBusinessProfile(
    tenantId: string | Types.ObjectId,
    input: UpdateBusinessProfileInput,
    actor: { id: string; ipAddress?: string; userAgent?: string; requestId?: string }
  ) {
    const tenant = await TenantModel.findById(tenantId);
    if (!tenant) {
      throw new NotFoundError('Business account not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    if (input.name) tenant.name = input.name;
    if (input.category) tenant.category = input.category;
    if (input.logoUrl !== undefined) tenant.logoUrl = input.logoUrl;
    if (input.description !== undefined) tenant.description = input.description;

    if (input.address) {
      tenant.address = {
        ...tenant.address,
        ...input.address
      };
    }

    await tenant.save();

    await AuditService.log({
      actorId: actor.id,
      actorType: 'USER',
      tenantId: tenant._id,
      action: 'BUSINESS_PROFILE_UPDATED',
      resourceType: 'Tenant',
      resourceId: tenant._id.toString(),
      requestId: actor.requestId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: { updatedFields: Object.keys(input) }
    });

    return tenant;
  }

  /**
   * Retrieves full context for the authenticated user and tenant
   */
  public static async getBusinessContext(
    userId: string | Types.ObjectId,
    tenantId: string | Types.ObjectId
  ) {
    const [tenant, membership, defaultBranch, subscription] = await Promise.all([
      TenantModel.findById(tenantId),
      TenantMembershipModel.findOne({ userId, tenantId, status: 'ACTIVE' }),
      BranchModel.findOne({ tenantId, isDefault: true, status: 'ACTIVE' }),
      SaasSubscriptionModel.findOne({ tenantId }).sort({ createdAt: -1 })
    ]);

    if (!tenant) {
      throw new NotFoundError('Business account not found', ErrorCodes.TENANT_NOT_FOUND);
    }

    const now = new Date();
    const isTrial = subscription?.planType === 'TRIAL';
    const remainingDays = subscription?.currentPeriodEnd
      ? Math.max(0, Math.ceil((subscription.currentPeriodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)))
      : 0;

    return {
      tenant: {
        id: tenant._id,
        name: tenant.name,
        slug: tenant.slug,
        category: tenant.category,
        status: tenant.status,
        address: tenant.address
      },
      membership: membership
        ? {
            role: membership.role,
            status: membership.status,
            joinedAt: membership.joinedAt
          }
        : null,
      defaultBranch: defaultBranch
        ? {
            id: defaultBranch._id,
            name: defaultBranch.name,
            isDefault: defaultBranch.isDefault
          }
        : null,
      subscription: subscription
        ? {
            id: subscription._id,
            planId: subscription.planId,
            planType: subscription.planType,
            status: subscription.status,
            isTrial,
            currentPeriodEnd: subscription.currentPeriodEnd,
            remainingDays
          }
        : null
    };
  }
}

