import { Request, Response, NextFunction } from 'express';
import { TenantStatus } from '../shared/enums/tenantStatus.enum';
import { TenantSuspendedError, ForbiddenError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole } from '../shared/enums/roles.enum';

/**
 * Tenant Status Guard:
 * Blocks suspended or archived businesses from accessing protected operations.
 * Allows suspended businesses to authenticate, but operational routes will be blocked.
 */
export const tenantStatusGuard = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  // Super Admins acting under platform session bypass tenant status restrictions
  if (req.user?.platformRole === PlatformRole.SUPER_ADMIN && req.role === PlatformRole.SUPER_ADMIN) {
    return next();
  }

  const tenant = req.tenant;
  if (!tenant) {
    return next(
      new ForbiddenError('Business context required', ErrorCodes.TENANT_NOT_FOUND)
    );
  }

  if (tenant.status === TenantStatus.SUSPENDED || tenant.suspension?.isSuspended) {
    return next(
      new TenantSuspendedError(
        'Your business account is suspended. Please contact platform administrator.'
      )
    );
  }

  if (tenant.status === TenantStatus.ARCHIVED) {
    return next(
      new ForbiddenError(
        'This business account has been archived.',
        ErrorCodes.TENANT_ARCHIVED
      )
    );
  }

  next();
};

