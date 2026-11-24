import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../../config/env';
import { AuthenticationError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export interface AccessTokenPayload {
  userId: string;
  sessionId: string;
  tenantId?: string;
  role?: string;
  tokenType: 'ACCESS';
}

export class JwtUtil {
  public static signAccessToken(payload: Omit<AccessTokenPayload, 'tokenType'>): string {
    const options: SignOptions = {
      expiresIn: env.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      algorithm: 'HS256'
    };

    return jwt.sign(
      {
        ...payload,
        tokenType: 'ACCESS'
      },
      env.JWT_ACCESS_SECRET,
      options
    );
  }

  public static verifyAccessToken(token: string): AccessTokenPayload {
    try {
      const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
        algorithms: ['HS256']
      }) as AccessTokenPayload;

      if (decoded.tokenType !== 'ACCESS') {
        throw new AuthenticationError('Invalid token type', ErrorCodes.AUTH_TOKEN_INVALID);
      }

      return decoded;
    } catch (err: unknown) {
      if (err instanceof AuthenticationError) throw err;
      if (err instanceof jwt.TokenExpiredError) {
        throw new AuthenticationError('Access token has expired', ErrorCodes.AUTH_TOKEN_EXPIRED);
      }
      throw new AuthenticationError('Invalid or corrupted access token', ErrorCodes.AUTH_TOKEN_INVALID);
    }
  }
}

