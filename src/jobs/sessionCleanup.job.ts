import { SessionModel } from '../modules/auth/session.model';
import { OtpVerificationModel } from '../modules/auth/otpVerification.model';
import { logger } from '../observability/logger';

export class SessionCleanupJob {
  /**
   * Revokes sessions that have passed their absolute 24-hour lifetime,
   * and marks expired OTP records.
   */
  public static async execute(): Promise<{ expiredSessions: number; expiredOtps: number }> {
    logger.info('Starting session & OTP cleanup job');
    const now = new Date();

    // Revoke sessions exceeding 24h absolute expiration
    const sessionResult = await SessionModel.updateMany(
      {
        expiresAt: { $lt: now },
        isRevoked: false
      },
      {
        $set: {
          isRevoked: true,
          revokedAt: now,
          revocationReason: 'ABSOLUTE_LIFETIME_EXPIRED_JOB'
        }
      }
    );

    // Mark expired unused OTPs
    const otpResult = await OtpVerificationModel.updateMany(
      {
        expiresAt: { $lt: now },
        isUsed: false
      },
      {
        $set: {
          isUsed: true
        }
      }
    );

    logger.info(
      {
        expiredSessions: sessionResult.modifiedCount,
        expiredOtps: otpResult.modifiedCount
      },
      'Session & OTP cleanup job finished'
    );

    return {
      expiredSessions: sessionResult.modifiedCount,
      expiredOtps: otpResult.modifiedCount
    };
  }
}

