import { Types } from 'mongoose';
import { IUser, UserModel } from '../users/user.model';
import { IOtpVerification, OtpVerificationModel } from './otpVerification.model';
import { ISession, SessionModel } from './session.model';
import { OtpPurpose } from '../../shared/enums/otpPurpose.enum';

export class AuthRepository {
  public static async findUserByEmail(email: string): Promise<IUser | null> {
    return UserModel.findOne({ email: email.toLowerCase().trim() });
  }

  public static async findUserById(userId: string | Types.ObjectId): Promise<IUser | null> {
    return UserModel.findById(userId);
  }

  public static async createOrUpdatePendingUser(
    userData: Partial<IUser>
  ): Promise<IUser> {
    const email = userData.email!.toLowerCase().trim();
    return UserModel.findOneAndUpdate(
      { email },
      {
        $set: {
          name: userData.name,
          email,
          phone: userData.phone,
          status: 'PENDING',
          isEmailVerified: false
        }
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  }

  public static async markEmailVerified(userId: Types.ObjectId): Promise<IUser | null> {
    return UserModel.findByIdAndUpdate(
      userId,
      {
        $set: {
          isEmailVerified: true,
          status: 'ACTIVE'
        }
      },
      { returnDocument: 'after' }
    );
  }

  public static async createOtpVerification(data: {
    email: string;
    otpHash: string;
    purpose: OtpPurpose;
    expiresAt: Date;
    resendCooldownUntil: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<IOtpVerification> {
    // Invalidate previous active OTPs for the same email and purpose
    await OtpVerificationModel.updateMany(
      {
        email: data.email.toLowerCase().trim(),
        purpose: data.purpose,
        isUsed: false
      },
      { $set: { isUsed: true } }
    );

    return OtpVerificationModel.create({
      ...data,
      email: data.email.toLowerCase().trim(),
      attempts: 0,
      isUsed: false
    });
  }

  public static async findLatestOtp(
    email: string,
    purpose: OtpPurpose
  ): Promise<IOtpVerification | null> {
    return OtpVerificationModel.findOne({
      email: email.toLowerCase().trim(),
      purpose,
      isUsed: false
    }).sort({ createdAt: -1 });
  }

  public static async incrementOtpAttempts(otpId: Types.ObjectId): Promise<IOtpVerification | null> {
    return OtpVerificationModel.findByIdAndUpdate(
      otpId,
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' }
    );
  }

  public static async markOtpUsed(otpId: Types.ObjectId): Promise<IOtpVerification | null> {
    return OtpVerificationModel.findOneAndUpdate(
      { _id: otpId, isUsed: false },
      { $set: { isUsed: true, usedAt: new Date() } },
      { returnDocument: 'after' }
    );
  }

  public static async createSession(data: {
    userId: Types.ObjectId;
    tenantId?: Types.ObjectId | null;
    refreshTokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<ISession> {
    return SessionModel.create({
      ...data,
      isRevoked: false,
      lastActiveAt: new Date()
    });
  }

  public static async findSessionById(sessionId: string | Types.ObjectId): Promise<ISession | null> {
    return SessionModel.findById(sessionId);
  }

  public static async findSessionByTokenHash(hash: string): Promise<ISession | null> {
    return SessionModel.findOne({ refreshTokenHash: hash });
  }

  public static async rotateSessionToken(
    sessionId: Types.ObjectId,
    newHash: string,
    oldHash: string
  ): Promise<ISession | null> {
    return SessionModel.findByIdAndUpdate(
      sessionId,
      {
        $set: {
          refreshTokenHash: newHash,
          lastActiveAt: new Date()
        },
        $addToSet: {
          previousTokenHashes: oldHash
        }
      },
      { returnDocument: 'after' }
    );
  }

  public static async findSessionByPreviousTokenHash(hash: string): Promise<ISession | null> {
    return SessionModel.findOne({ previousTokenHashes: hash });
  }

  public static async revokeSession(
    sessionId: string | Types.ObjectId,
    reason: string = 'REVOKED'
  ): Promise<ISession | null> {
    return SessionModel.findByIdAndUpdate(
      sessionId,
      {
        $set: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: reason
        }
      },
      { returnDocument: 'after' }
    );
  }

  public static async revokeAllUserSessions(
    userId: string | Types.ObjectId,
    reason: string = 'REVOKE_ALL'
  ): Promise<void> {
    await SessionModel.updateMany(
      { userId, isRevoked: false },
      {
        $set: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: reason
        }
      }
    );
  }
}
