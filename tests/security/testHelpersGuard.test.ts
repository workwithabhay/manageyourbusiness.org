import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { env } from '../../src/config/env';

describe('Security: Test-Only OTP Helper Guard', () => {
  const originalEnableFlag = process.env.ENABLE_E2E_TEST_HELPERS;
  const originalSecret = process.env.E2E_TEST_SECRET;
  const originalEnvNodeEnv = env.NODE_ENV;

  afterEach(() => {
    process.env.ENABLE_E2E_TEST_HELPERS = originalEnableFlag;
    process.env.E2E_TEST_SECRET = originalSecret;
    (env as { NODE_ENV: string }).NODE_ENV = originalEnvNodeEnv;
  });

  it('returns 404 when ENABLE_E2E_TEST_HELPERS is not enabled', async () => {
    delete process.env.ENABLE_E2E_TEST_HELPERS;
    const app = createApp();
    const res = await request(app).get('/api/v1/__test__/latest-otp?email=a@b.com');
    expect(res.status).toBe(404);
  });

  it('returns 404 when NODE_ENV is production even if flags are set', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    process.env.ENABLE_E2E_TEST_HELPERS = 'true';
    process.env.E2E_TEST_SECRET = 'secret-123';
    const app = createApp();
    const res = await request(app)
      .get('/api/v1/__test__/latest-otp?email=a@b.com')
      .set('x-e2e-secret', 'secret-123');
    expect(res.status).toBe(404);
  });

  it('returns 403 when enabled in test mode but x-e2e-secret header is missing or wrong', async () => {
    (env as { NODE_ENV: string }).NODE_ENV = 'test';
    process.env.ENABLE_E2E_TEST_HELPERS = 'true';
    process.env.E2E_TEST_SECRET = 'secret-123';
    const app = createApp();
    const res = await request(app)
      .get('/api/v1/__test__/latest-otp?email=a@b.com')
      .set('x-e2e-secret', 'wrong-secret');
    expect(res.status).toBe(403);
  });
});
