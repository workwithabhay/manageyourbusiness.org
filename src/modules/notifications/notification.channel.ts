import { EmailService } from '../../integrations/email/email.service';
import {
  NotificationDeliveryModel,
  INotificationDelivery
} from './notificationDelivery.model';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPriority,
  NotificationRecipientType
} from './notification.enums';
import { logger } from '../../observability/logger';
import { Types } from 'mongoose';

export interface WhatsAppNotificationPayload {
  toPhone: string;
  templateName: string;
  variables: Record<string, string>;
}

export interface IWhatsAppProvider {
  readonly name: string;
  isConfigured(): boolean;
  sendTemplate(payload: WhatsAppNotificationPayload): Promise<{
    success: boolean;
    messageId?: string;
    error?: string;
  }>;
}

/**
 * Placeholder adapter prepared for future WhatsApp Business API integration.
 * Deliberately never fakes message delivery until real provider credentials are wired.
 */
class UnconfiguredWhatsAppProvider implements IWhatsAppProvider {
  public readonly name = 'whatsapp_unconfigured';

  public isConfigured(): boolean {
    return false;
  }

  public async sendTemplate(): Promise<{
    success: boolean;
    messageId?: string;
    error?: string;
  }> {
    return {
      success: false,
      error: 'WhatsApp provider credentials are not configured yet'
    };
  }
}

export class NotificationChannelDispatcher {
  private static whatsappProvider: IWhatsAppProvider = new UnconfiguredWhatsAppProvider();

  public static setWhatsAppProvider(provider: IWhatsAppProvider): void {
    this.whatsappProvider = provider;
  }

  public static getWhatsAppProvider(): IWhatsAppProvider {
    return this.whatsappProvider;
  }

  private static computeNextRetryDate(attempts: number): Date {
    // Exponential backoff: 2m, 10m, 30m
    const delaysMinutes = [2, 10, 30];
    const minutes = delaysMinutes[Math.min(attempts - 1, delaysMinutes.length - 1)] || 30;
    return new Date(Date.now() + minutes * 60 * 1000);
  }

  public static async enqueueAndSendEmail(params: {
    notificationId?: Types.ObjectId | null;
    tenantId?: Types.ObjectId | null;
    recipientType: NotificationRecipientType;
    recipientEmail: string;
    category: NotificationCategory;
    eventType: string;
    priority: NotificationPriority;
    subject: string;
    textBody: string;
    htmlBody: string;
    templateName: string;
    idempotencyKey?: string;
  }): Promise<INotificationDelivery | null> {
    const normalizedEmail = params.recipientEmail.toLowerCase().trim();
    if (!normalizedEmail) return null;

    let delivery: INotificationDelivery;
    try {
      delivery = await NotificationDeliveryModel.create({
        notificationId: params.notificationId || null,
        tenantId: params.tenantId || null,
        recipientType: params.recipientType,
        recipientEmail: normalizedEmail,
        channel: NotificationChannel.EMAIL,
        category: params.category,
        eventType: params.eventType,
        priority: params.priority,
        subject: params.subject,
        textBody: params.textBody,
        htmlBody: params.htmlBody,
        templateName: params.templateName,
        status: NotificationDeliveryStatus.PENDING,
        attempts: 0,
        maxAttempts: 3,
        idempotencyKey: params.idempotencyKey
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        // Idempotent duplicate delivery already recorded
        return null;
      }
      logger.error({ err, eventType: params.eventType }, 'Failed to persist notification delivery record');
      return null;
    }

    return this.attemptEmailDelivery(delivery);
  }

  public static async attemptEmailDelivery(
    delivery: INotificationDelivery
  ): Promise<INotificationDelivery> {
    if (!delivery.recipientEmail) {
      delivery.status = NotificationDeliveryStatus.SKIPPED;
      delivery.errorMessage = 'Recipient email missing';
      delivery.nextRetryAt = null;
      await delivery.save();
      return delivery;
    }

    delivery.attempts += 1;
    delivery.lastAttemptAt = new Date();

    try {
      const result = await EmailService.send(
        {
          to: delivery.recipientEmail,
          subject: delivery.subject,
          text: delivery.textBody,
          html: delivery.htmlBody || delivery.textBody
        },
        delivery.templateName
      );

      delivery.providerName = result.provider;

      if (result.success) {
        delivery.status = NotificationDeliveryStatus.SENT;
        delivery.sentAt = new Date();
        delivery.providerMessageId = result.messageId;
        delivery.nextRetryAt = null;
        delivery.errorMessage = undefined;
      } else {
        const exhausted = delivery.attempts >= delivery.maxAttempts;
        delivery.status = exhausted
          ? NotificationDeliveryStatus.FAILED
          : NotificationDeliveryStatus.RETRYING;
        delivery.errorMessage = (result.error || 'Email delivery failed').slice(0, 500);
        delivery.nextRetryAt = exhausted ? null : this.computeNextRetryDate(delivery.attempts);
      }
    } catch (err: unknown) {
      const exhausted = delivery.attempts >= delivery.maxAttempts;
      delivery.status = exhausted
        ? NotificationDeliveryStatus.FAILED
        : NotificationDeliveryStatus.RETRYING;
      delivery.errorMessage = (
        err instanceof Error ? err.message : 'Unexpected email dispatch error'
      ).slice(0, 500);
      delivery.nextRetryAt = exhausted ? null : this.computeNextRetryDate(delivery.attempts);
      logger.error({ err, deliveryId: delivery._id }, 'Notification email dispatch error');
    }

    await delivery.save();
    return delivery;
  }
}

