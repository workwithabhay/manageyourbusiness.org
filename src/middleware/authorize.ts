import { Request, Response, NextFunction } from 'express';
import { ForbiddenError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { PlatformRole, TenantRole } from '../shared/enums/roles.enum';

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

    // Platform Super Admin always has authorization
    if (req.user.platformRole === PlatformRole.SUPER_ADMIN) {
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
 */
export const requireSuperAdmin = (
  req: Request,
  _res: Response,
  next: NextFunction
): void => {
  if (!req.user || req.user.platformRole !== PlatformRole.SUPER_ADMIN) {
    return next(
      new ForbiddenError(
        'Platform Super Admin authorization required.',
        ErrorCodes.AUTH_SUPER_ADMIN_UNAUTHORIZED
      )
    );
  }
  next();
};

