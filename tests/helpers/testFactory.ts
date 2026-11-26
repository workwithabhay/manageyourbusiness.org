import { Types } from 'mongoose';
import { UserModel } from '../../src/modules/users/user.model';
import { TenantModel } from '../../src/modules/tenants/tenant.model';
import { BranchModel } from '../../src/modules/branches/branch.model';
import { TenantMembershipModel } from '../../src/modules/tenants/tenantMembership.model';
import { SaasSubscriptionModel } from '../../src/modules/subscriptions/subscription.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { SessionModel } from '../../src/modules/auth/session.model';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { BusinessCategory, TenantStatus } from '../../src/shared/enums/tenantStatus.enum';
import { TenantRole } from '../../src/shared/enums/roles.enum';
import { SubscriptionStatus, PlanType } from '../../src/shared/enums/subscriptionStatus.enum';

export class TestFactory {
  public static async createTenantContext(options?: {
    tenantName?: string;
    slug?: string;
    category?: BusinessCategory;
    tenantStatus?: TenantStatus;
    subscriptionStatus?: SubscriptionStatus;
    subscriptionExpired?: boolean;
    role?: TenantRole;
  }) {
    const randomId = Math.floor(1000 + Math.random() * 9000);
    const email = `owner_${randomId}@business.com`;
    const slug = options?.slug || `test-biz-${randomId}`;

    const user = await UserModel.create({
      name: `Business Owner ${randomId}`,
      email,
      phone: `98765${randomId}`,
      status: 'ACTIVE',
      isEmailVerified: true
    });

    const tenant = await TenantModel.create({
      name: options?.tenantName || `Test Business ${randomId}`,
      slug,
      category: options?.category || BusinessCategory.GYM_FITNESS,
      ownerUserId: user._id,
      status: options?.tenantStatus || TenantStatus.ACTIVE,
      address: {
        city: 'New Delhi',
        state: 'Delhi',
        pinCode: '110001',
        country: 'India',
        timezone: 'Asia/Kolkata'
      }
    });

    const branch = await BranchModel.create({
      tenantId: tenant._id,
      name: 'Main Facility',
      isDefault: true,
      status: 'ACTIVE'
    });

    const membership = await TenantMembershipModel.create({
      userId: user._id,
      tenantId: tenant._id,
      role: options?.role || TenantRole.OWNER,
      status: 'ACTIVE'
    });

    const now = new Date();
    const currentPeriodEnd = options?.subscriptionExpired
      ? new Date(now.getTime() - 24 * 60 * 60 * 1000)
      : new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    const subscription = await SaasSubscriptionModel.create({
      tenantId: tenant._id,
      planId: 'starter-plan',
      planType: PlanType.TRIAL,
      status: options?.subscriptionStatus || SubscriptionStatus.TRIAL,
      billingCycle: 'MONTHLY',
      startDate: new Date(now.getTime() - 1000),
      endDate: currentPeriodEnd,
      currentPeriodStart: new Date(now.getTime() - 1000),
      currentPeriodEnd,
      autoRenew: false,
      remindersSent: []
    });

    const rawRefresh = CryptoUtil.generateRefreshToken();
    const session = await SessionModel.create({
      userId: user._id,
      tenantId: tenant._id,
      refreshTokenHash: CryptoUtil.hashRefreshToken(rawRefresh),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    const accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: tenant._id.toString(),
      role: membership.role
    });

    return {
      user,
      tenant,
      branch,
      membership,
      subscription,
      session,
      accessToken
    };
  }

  public static async createStaffUser(
    tenantId: Types.ObjectId,
    role: TenantRole
  ) {
    const randomId = Math.floor(1000 + Math.random() * 9000);
    const email = `staff_${role.toLowerCase()}_${randomId}@business.com`;

    const user = await UserModel.create({
      name: `Staff ${role} ${randomId}`,
      email,
      phone: `91234${randomId}`,
      status: 'ACTIVE',
      isEmailVerified: true
    });

    const membership = await TenantMembershipModel.create({
      userId: user._id,
      tenantId,
      role,
      status: 'ACTIVE'
    });

    const rawRefresh = CryptoUtil.generateRefreshToken();
    const session = await SessionModel.create({
      userId: user._id,
      tenantId,
      refreshTokenHash: CryptoUtil.hashRefreshToken(rawRefresh),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    const accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: tenantId.toString(),
      role
    });

    return { user, membership, session, accessToken };
  }

  public static async createCustomerUser(
    tenantId: Types.ObjectId,
    branchId: Types.ObjectId,
    customerOptions?: {
      email?: string;
      fullName?: string;
      phone?: string;
    }
  ) {
    const randomId = Math.floor(1000 + Math.random() * 9000);
    const email = customerOptions?.email || `customer_${randomId}@gmail.com`;
    const phone = customerOptions?.phone || `99887${randomId}`;

    const user = await UserModel.create({
      name: customerOptions?.fullName || `Customer ${randomId}`,
      email,
      phone,
      status: 'ACTIVE',
      isEmailVerified: true
    });

    const customer = await CustomerModel.create({
      tenantId,
      branchId,
      userId: user._id,
      customerCode: `CUST-${randomId}`,
      firstName: customerOptions?.fullName?.split(' ')[0] || 'Customer',
      lastName: customerOptions?.fullName?.split(' ')[1] || `${randomId}`,
      fullName: customerOptions?.fullName || `Customer ${randomId}`,
      phone,
      normalizedPhone: phone,
      email,
      normalizedEmail: email.toLowerCase(),
      countryCallingCode: '+91',
      status: 'ACTIVE',
      registrationSource: 'MANUAL',
      registeredAt: new Date()
    });

    const rawRefresh = CryptoUtil.generateRefreshToken();
    const session = await SessionModel.create({
      userId: user._id,
      tenantId,
      refreshTokenHash: CryptoUtil.hashRefreshToken(rawRefresh),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      isRevoked: false
    });

    const accessToken = JwtUtil.signAccessToken({
      userId: user._id.toString(),
      sessionId: session._id.toString(),
      tenantId: tenantId.toString(),
      role: 'CUSTOMER'
    });

    return { user, customer, session, accessToken };
  }
}
