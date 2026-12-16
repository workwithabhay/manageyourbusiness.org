import { SubscriptionReminderJob } from './subscriptionReminder.job';
import { CustomerPaymentReminderJob } from './customerPaymentReminder.job';
import { SessionCleanupJob } from './sessionCleanup.job';
import { NotificationReminderJob } from './notificationReminder.job';
import { logger } from '../observability/logger';

export class BackgroundScheduler {
  private static timer: NodeJS.Timeout | null = null;
  private static isRunning = false;

  public static start(intervalMs: number = 60 * 60 * 1000): void {
    if (this.timer) return;

    logger.info({ intervalMs }, 'Starting persistent background scheduler');
    this.timer = setInterval(async () => {
      await this.runJobs();
    }, intervalMs);

    // Also run immediately on startup in background (non-blocking)
    setImmediate(async () => {
      await this.runJobs();
    });
  }

  public static async runJobs(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      await SessionCleanupJob.execute();
      await SubscriptionReminderJob.execute();
      await CustomerPaymentReminderJob.execute();
      await NotificationReminderJob.execute();
    } catch (err) {
      logger.error({ err }, 'Error running background scheduler jobs');
    } finally {
      this.isRunning = false;
    }
  }

  public static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info('Background scheduler stopped');
    }
  }
}

