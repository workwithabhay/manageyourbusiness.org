process.env.NODE_ENV = 'test';
process.env.PORT = process.env.PORT || '5002';
process.env.EMAIL_PROVIDER = 'mock';
process.env.ENABLE_E2E_TEST_HELPERS = 'true';
process.env.E2E_TEST_SECRET = process.env.E2E_TEST_SECRET || 'e2e-local-test-secret-do-not-use-in-prod';
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || 'http://localhost:3001,http://localhost:3000';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3001';
process.env.API_BASE_URL = process.env.API_BASE_URL || 'http://localhost:5002/api/v1';

import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createApp } from '../src/app';
import { DatabaseConnection } from '../src/config/database';
import { seedSaasPlans } from '../src/database/seed';
import { EmailService } from '../src/integrations/email/email.service';
import { MockEmailProvider } from '../src/integrations/email/mock.provider';

async function startE2EBackend() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1 }
  });
  const uri = replSet.getUri();
  process.env.MONGODB_URI = uri;

  await DatabaseConnection.connect(uri);
  await seedSaasPlans();

  // Force MockEmailProvider so OTPs never leave the local test process
  EmailService.setProvider(new MockEmailProvider());

  const app = createApp();
  const port = Number(process.env.PORT || 5002);
  const server = app.listen(port, () => {
    console.log(`[E2E Backend] Listening on http://localhost:${port} with MongoMemoryReplSet & MockEmailProvider`);
  });

  const shutdown = async () => {
    server.close();
    await DatabaseConnection.disconnect();
    await replSet.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startE2EBackend().catch((err) => {
  console.error('[E2E Backend] Failed to start:', err);
  process.exit(1);
});
