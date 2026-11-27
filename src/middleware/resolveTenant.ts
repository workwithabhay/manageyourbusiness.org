import { Request, Response, NextFunction } from 'express';
import { TenantModel, ITenant } from '../modules/tenants/tenant.model';
import { ForbiddenError, NotFoundError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole } from '../shared/enums/roles.enum';

/**
 * Tenant Resolution Middleware:
 * 1. Establishes the authorized tenant from the user's active session.
 * 2. Compares any client-provided tenantId against session tenantId (anti-spoofing).
 * 3. Fetches the Tenant document from DB and attaches to `req.tenant`.
 */
export const resolveTenant = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const isSuperAdmin = req.user?.platformRole === PlatformRole.SUPER_ADMIN && req.role === PlatformRole.SUPER_ADMIN;

    // Super Admin can pass tenantId in params or query to inspect a specific tenant
    if (isSuperAdmin) {
      const explicitTenantId = req.params.tenantId || req.query.tenantId || req.body?.tenantId;
      if (explicitTenantId) {
        const tenant = await TenantModel.findById(explicitTenantId);
        if (tenant) {
          req.tenant = tenant;
          req.tenantId = tenant._id.toString();
        }
      }
      return next();
    }

    // For standard users, tenantId MUST exist on their session
    const sessionTenantId = req.session?.tenantId || req.tenantId;
    if (!sessionTenantId) {
      throw new ForbiddenError(
        'No active business membership found for this user.',
        ErrorCodes.TENANT_MEMBERSHIP_REQUIRED
      );
    }

    // Cross-tenant access anti-spoofing check
    const requestedTenantId =
      req.params.tenantId || req.query.tenantId || req.body?.tenantId;

    if (requestedTenantId && String(requestedTenantId) !== String(sessionTenantId)) {
      throw new ForbiddenError(
        'Cross-tenant access violation: You are not authorized to access data for another business.',
        ErrorCodes.CROSS_TENANT_ACCESS_DENIED
      );
    }

    // Fetch tenant from database
    const tenant = await TenantModel.findById(sessionTenantId);
    if (!tenant) {
      throw new NotFoundError(
        'Business account not found.',
        ErrorCodes.TENANT_NOT_FOUND
      );
    }

    req.tenant = tenant;
    req.tenantId = tenant._id.toString();

    next();
  } catch (error) {
    next(error);
  }
};
