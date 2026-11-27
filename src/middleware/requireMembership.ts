import { Request, Response, NextFunction } from 'express';
import { TenantMembershipModel, ITenantMembership } from '../modules/tenants/tenantMembership.model';
import { ForbiddenError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole } from '../shared/enums/roles.enum';

/**
 * Membership Authorization Middleware:
 * Verifies that the authenticated user holds a real, currently ACTIVE membership
 * in the resolved business tenant. Prevents access if user was removed or deactivated.
 */
export const requireMembership = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    // Super Admins acting under platform session bypass tenant membership requirements
    if (req.user?.platformRole === PlatformRole.SUPER_ADMIN && req.role === PlatformRole.SUPER_ADMIN) {
      return next();
    }

    if (!req.user || !req.tenant) {
      throw new ForbiddenError(
        'User or tenant context missing',
        ErrorCodes.AUTH_UNAUTHORIZED
      );
    }

    const membership = await TenantMembershipModel.findOne({
      userId: req.user._id,
      tenantId: req.tenant._id
    });

    if (!membership || membership.status !== 'ACTIVE') {
      throw new ForbiddenError(
        'You do not have an active membership with this business.',
        ErrorCodes.TENANT_MEMBERSHIP_REQUIRED,
        { membershipStatus: membership?.status || 'NONE' }
      );
    }

    // Attach active membership and role to request
    req.membership = membership;
    req.role = membership.role;

    next();
  } catch (error) {
    next(error);
  }
};

