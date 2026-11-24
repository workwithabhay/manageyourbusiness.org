import crypto from 'crypto';

export class CryptoUtil {
  /**
   * Generates a cryptographically secure 6-digit OTP string.
   */
  public static generateOtp(): string {
    return crypto.randomInt(100000, 1000000).toString();
  }

  /**
   * Hashes an OTP with a pepper to ensure OTPs cannot be recovered from database dumps.
   */
  public static hashOtp(otp: string, email: string): string {
    return crypto
      .createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'otp-pepper-fallback')
      .update(`${email.toLowerCase().trim()}:${otp}`)
      .digest('hex');
  }

  /**
   * Validates an OTP safely against a stored hash using constant-time comparison.
   */
  public static verifyOtpHash(otp: string, email: string, storedHash: string): boolean {
    const computedHash = this.hashOtp(otp, email);
    try {
      const a = Buffer.from(computedHash, 'hex');
      const b = Buffer.from(storedHash, 'hex');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  /**
   * Generates a secure random refresh token string (64 bytes hex).
   */
  public static generateRefreshToken(): string {
    return crypto.randomBytes(64).toString('hex');
  }

  /**
   * Hashes a refresh token using SHA-256 before storage in database.
   */
  public static hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Timing-safe comparison of refresh token hash.
   */
  public static verifyRefreshTokenHash(token: string, storedHash: string): boolean {
    const computedHash = this.hashRefreshToken(token);
    try {
      const a = Buffer.from(computedHash, 'hex');
      const b = Buffer.from(storedHash, 'hex');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  /**
   * Normalizes an email string (lowercase, trimmed).
   */
  public static normalizeEmail(email: string): string {
    return email.toLowerCase().trim();
  }

  /**
   * Generates a cryptographically secure random public token (32 bytes hex).
   */
  public static generatePublicToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Normalizes a phone number by stripping whitespace, symbols, and standard country prefixes.
   */
  public static normalizePhone(phone: string): string {
    const cleaned = phone.replace(/[\s\-\(\)\.]/g, '').trim();
    // If standard Indian +91 or 91 with 10 following digits
    if (cleaned.startsWith('+91') && cleaned.length === 13) {
      return cleaned.slice(3);
    }
    if (cleaned.startsWith('91') && cleaned.length === 12) {
      return cleaned.slice(2);
    }
    if (cleaned.startsWith('0') && cleaned.length === 11) {
      return cleaned.slice(1);
    }
    return cleaned;
  }
}

