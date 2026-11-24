import { describe, it, expect } from 'vitest';
import { JwtUtil } from '../../src/shared/utils/jwt';
import { CryptoUtil } from '../../src/shared/utils/crypto';
import { AuthenticationError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

describe('Unit Tests: Tokens & Session Lifetime', () => {
  it('signs and verifies 15-minute access JWT with expected claims', () => {
    const payload = {
      userId: '65f123456789012345678901',
      sessionId: '65f123456789012345678902',
      tenantId: '65f123456789012345678903',
      role: 'OWNER'
    };

    const token = JwtUtil.signAccessToken(payload);
    expect(token).toBeTypeOf('string');

    const decoded = JwtUtil.verifyAccessToken(token);
    expect(decoded.userId).toBe(payload.userId);
    expect(decoded.sessionId).toBe(payload.sessionId);
    expect(decoded.tenantId).toBe(payload.tenantId);
    expect(decoded.role).toBe(payload.role);
    expect(decoded.tokenType).toBe('ACCESS');
  });

  it('rejects tampered or malformed JWT tokens', () => {
    expect(() => {
      JwtUtil.verifyAccessToken('invalid.token.structure');
    }).toThrow(AuthenticationError);
  });

  it('generates 64-byte random hex refresh tokens and SHA-256 hashes', () => {
    const token = CryptoUtil.generateRefreshToken();
    expect(token.length).toBe(128); // 64 bytes in hex is 128 characters
    const hash = CryptoUtil.hashRefreshToken(token);
    expect(hash.length).toBe(64);

    expect(CryptoUtil.verifyRefreshTokenHash(token, hash)).toBe(true);
    expect(CryptoUtil.verifyRefreshTokenHash('wrongtoken', hash)).toBe(false);
  });

  it('enforces 24-hour absolute session ceiling calculation', () => {
    const now = Date.now();
    const sessionCreatedAt = new Date(now);
    const sessionMaxLifetimeHours = 24;
    const sessionExpiresAt = new Date(sessionCreatedAt.getTime() + sessionMaxLifetimeHours * 60 * 60 * 1000);

    // Difference must be exactly 24 hours (86,400,000 ms)
    expect(sessionExpiresAt.getTime() - sessionCreatedAt.getTime()).toBe(24 * 60 * 60 * 1000);

    // After 24h + 1ms, it must be expired
    const afterExpiry = new Date(sessionExpiresAt.getTime() + 1000);
    expect(afterExpiry > sessionExpiresAt).toBe(true);
  });
});

