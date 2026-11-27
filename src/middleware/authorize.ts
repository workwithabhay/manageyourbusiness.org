import { Request, Response, NextFunction } from 'express';
import { ForbiddenError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole, TenantRole } from '../shared/enums/roles.enum';
import { env } from '../config/env';

/**
 * Role-based authorization middleware
 */
export const requireRoles = (...allowedRoles: (TenantRole | PlatformRole | string)[]) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(
        new ForbiddenError('User context not found', ErrorCodes.AUTH_UNAUTHORIZED)
      );
    }

    // Platform Super Admin session has authorization
    if (req.user.platformRole === PlatformRole.SUPER_ADMIN && req.role === PlatformRole.SUPER_ADMIN) {
      return next();
    }

    const userRole = req.role;
    if (!userRole || !allowedRoles.includes(userRole)) {
      return next(
        new ForbiddenError(
          'You do not have permission to perform this action.',
          ErrorCodes.AUTH_FORBIDDEN,
          { requiredRoles: allowedRoles, currentRole: userRole }
        )
      );
    }

    next();
  };
};

/**
 * Super Admin platform guard
 * Ensures:
 * 1. User has SUPER_ADMIN platform role
 * 2. Token role is SUPER_ADMIN (minted via super admin auth, not ordinary tenant login)
 * 3. Session is not a tenant session (tenantId is null)
 * 4. User email is currently present in active allowlist
 * 5. User account is ACTIVE
 */
export const requireSuperAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  if (
    !req.user ||
    req.user.platformRole !== PlatformRole.SUPER_ADMIN ||
    req.role !== PlatformRole.SUPER_ADMIN ||
    (req.session && req.session.tenantId !== null && req.session.tenantId !== undefined)
  ) {
    return next(
      new ForbiddenError(
        'Platform Super Admin authorization required.',
        ErrorCodes.AUTH_SUPER_ADMIN_UNAUTHORIZED
      )
    );
  }

  // Allowlist revalidation
  const rawList = env.SUPER_ADMIN_EMAILS || env.SUPER_ADMIN_EMAIL || '';
  const allowlisted = rawList
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);

  if (!allowlisted.includes(req.user.email.toLowerCase().trim())) {
    return next(
      new ForbiddenError(
        'Platform Super Admin authorization required. Account is not allowlisted.',
        ErrorCodes.AUTH_SUPER_ADMIN_UNAUTHORIZED
      )
    );
  }

  if (req.user.status !== 'ACTIVE') {
    return next(
      new ForbiddenError(
        'Super Admin account is inactive.',
        ErrorCodes.AUTH_SUPER_ADMIN_UNAUTHORIZED
      )
    );
  }

  next();
};

