import { Request, Response, NextFunction } from 'express';
import { JwtUtil } from '../shared/utils/jwt';
import { AuthRepository } from '../modules/auth/auth.repository';
import { AuthenticationError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { IUser } from '../modules/users/user.model';
import { ISession } from '../modules/auth/session.model';
import { ITenant } from '../modules/tenants/tenant.model';
import { ITenantMembership } from '../modules/tenants/tenantMembership.model';

declare global {
  namespace Express {
    interface Request {
      user?: IUser;
      session?: ISession;
      tenantId?: string;
      tenant?: ITenant;
      membership?: ITenantMembership;
      role?: string;
    }
  }
}

export const authenticate = async (
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    let token: string | undefined;

    // Check Authorization Header: Bearer <token>
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.cookies && req.cookies.accessToken) {
      token = req.cookies.accessToken;
    }

    if (!token) {
      throw new AuthenticationError(
        'Authentication required. Please provide a valid access token.',
        ErrorCodes.AUTH_UNAUTHORIZED
      );
    }

    // Verify JWT structure and signature
    const payload = JwtUtil.verifyAccessToken(token);

    // Verify Session in database
    const session = await AuthRepository.findSessionById(payload.sessionId);
    if (!session || session.isRevoked) {
      throw new AuthenticationError(
        'Session has been revoked or is invalid. Please log in again.',
        ErrorCodes.AUTH_TOKEN_REVOKED
      );
    }

    // Verify absolute 24-hour lifetime
    if (new Date() > session.expiresAt) {
      await AuthRepository.revokeSession(session._id, 'ABSOLUTE_LIFETIME_EXPIRED');
      throw new AuthenticationError(
        'Your session has expired (24h limit reached). Please log in again.',
        ErrorCodes.AUTH_SESSION_EXPIRED
      );
    }

    // Verify User
    const user = await AuthRepository.findUserById(payload.userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new AuthenticationError('Account inactive or not found', ErrorCodes.AUTH_USER_NOT_FOUND);
    }

    // Attach to Request
    req.user = user;
    req.session = session;
    req.tenantId = session.tenantId ? session.tenantId.toString() : payload.tenantId;
    req.role = payload.role;

    next();
  } catch (error) {
    next(error);
  }
};

