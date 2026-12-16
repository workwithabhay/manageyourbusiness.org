import { createApp } from './app';
import { env } from './config/env';
import { DatabaseConnection } from './config/database';
import { logger } from './observability/logger';
import { seedSaasPlans } from './database/seed';
import { BackgroundScheduler } from './jobs/scheduler';

const startServer = async () => {
  try {
    // 1. Connect to Database
    await DatabaseConnection.connect(env.MONGODB_URI);

    // 2. Seed Plans Idempotently
    await seedSaasPlans();

    // 3. Start Background Scheduler (Subscription reminders & session cleanup)
    BackgroundScheduler.start();

    // 4. Create and start HTTP Application
    const app = createApp();
    const server = app.listen(env.PORT, () => {
      logger.info(
        { port: env.PORT, env: env.NODE_ENV, apiUrl: env.API_BASE_URL },
        `🚀 MBackend Multi-Tenant SaaS Engine running on port ${env.PORT}`
      );
      console.log(`\n🚀 MBackend Multi-Tenant SaaS Engine running on http://localhost:${env.PORT}`);
      console.log(`📡 Health Check: http://localhost:${env.PORT}/health/ready\n`);
    });

    // Graceful Shutdown Handling
    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Graceful shutdown initiated');
      server.close(async () => {
        logger.info('HTTP server closed');
        BackgroundScheduler.stop();
        await DatabaseConnection.disconnect();
        logger.info('Graceful shutdown completed');
        process.exit(0);
      });

      // Force shutdown after 10s timeout
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000).unref();
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // Handle Unhandled Promise Rejections & Uncaught Exceptions
    process.on('unhandledRejection', (reason, promise) => {
      logger.error({ reason, promise }, 'Unhandled Promise Rejection detected');
    });

    process.on('uncaughtException', (err) => {
      logger.fatal({ err }, 'Uncaught Exception detected, shutting down');
      shutdown('uncaughtException');
    });
  } catch (err) {
    logger.fatal({ err }, 'Failed to initialize server application');
    process.exit(1);
  }
};

if ((require.main === module || !process.env.VITEST) && process.env.VERCEL !== '1') {
  startServer();
}

