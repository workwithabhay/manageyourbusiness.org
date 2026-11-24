import { describe, it, expect } from 'vitest';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { AppError, ValidationError } from '../../src/shared/errors/appError';

describe('Unit Tests: OTP & Error Architecture', () => {
  it('generates a 6-digit cryptographically random numeric OTP', () => {
    const otp = CryptoUtil.generateOtp();
    expect(otp).toBeTypeOf('string');
    expect(otp.length).toBe(6);
    expect(/^\d{6}$/.test(otp)).toBe(true);
  });

  it('hashes OTP consistently with email and verifies with constant-time check', () => {
    const email = 'Owner@Business.COM ';
    const otp = '482910';
    const hash = CryptoUtil.hashOtp(otp, email);

    expect(hash).toBeTypeOf('string');
    expect(hash.length).toBe(64); // SHA-256 hex length

    // Correct verification
    const isValid = CryptoUtil.verifyOtpHash(otp, 'owner@business.com', hash);
    expect(isValid).toBe(true);

    // Wrong OTP
    const isInvalid = CryptoUtil.verifyOtpHash('123456', 'owner@business.com', hash);
    expect(isInvalid).toBe(false);

    // Wrong email
    const isWrongEmail = CryptoUtil.verifyOtpHash(otp, 'other@business.com', hash);
    expect(isWrongEmail).toBe(false);
  });

  it('normalizes email addresses consistently', () => {
    expect(CryptoUtil.normalizeEmail('  John.Doe@Example.COM  ')).toBe('john.doe@example.com');
  });

  it('formats custom application errors with stable error codes', () => {
    const appErr = new AppError(403, 'Access denied', ErrorCodes.AUTH_FORBIDDEN, { detail: 1 });
    expect(appErr.statusCode).toBe(403);
    expect(appErr.errorCode).toBe('AUTH_FORBIDDEN');
    expect(appErr.isOperational).toBe(true);

    const valErr = new ValidationError('Bad request payload', [{ field: 'email', message: 'Required' }]);
    expect(valErr.statusCode).toBe(400);
    expect(valErr.errorCode).toBe(ErrorCodes.VALIDATION_ERROR);
    expect(valErr.details).toHaveLength(1);
  });
});

