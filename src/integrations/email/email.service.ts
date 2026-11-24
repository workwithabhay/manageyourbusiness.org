import { IEmailProvider, EmailMessage, EmailSendResult } from './email.provider';
import { GmailEmailProvider } from './gmail.provider';
import { ZeptoEmailProvider } from './zepto.provider';
import { MockEmailProvider } from './mock.provider';
import { EmailDeliveryLogModel } from './emailDeliveryLog.model';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';

export class EmailService {
  private static providerInstance: IEmailProvider;

  public static getProvider(): IEmailProvider {
    if (!this.providerInstance) {
      if (env.NODE_ENV === 'test' || env.EMAIL_PROVIDER === 'mock') {
        this.providerInstance = new MockEmailProvider();
      } else if (env.EMAIL_PROVIDER === 'zepto') {
        this.providerInstance = new ZeptoEmailProvider();
      } else {
        this.providerInstance = new GmailEmailProvider();
      }
    }
    return this.providerInstance;
  }

  public static setProvider(provider: IEmailProvider): void {
    this.providerInstance = provider;
  }

  /**
   * Dispatches email and writes audit delivery log WITHOUT saving any plaintext OTP or secrets.
   */
  public static async send(
    message: EmailMessage,
    templateName: string
  ): Promise<EmailSendResult> {
    const provider = this.getProvider();

    // Create initial queued delivery log
    const logEntry = await EmailDeliveryLogModel.create({
      recipient: message.to.toLowerCase().trim(),
      template: templateName,
      provider: provider.name,
      deliveryStatus: 'QUEUED',
      attemptCount: 1
    });

    try {
      const result = await provider.sendEmail(message);

      if (result.success) {
        logEntry.deliveryStatus = 'ACCEPTED';
        logEntry.providerMessageId = result.messageId;
        await logEntry.save();
        logger.info(
          { recipient: message.to, template: templateName, provider: provider.name, messageId: result.messageId },
          'Email accepted for delivery by provider'
        );
      } else {
        logEntry.deliveryStatus = 'FAILED';
        logEntry.errorDetails = result.error || 'Provider rejected email';
        await logEntry.save();
        logger.error(
          { recipient: message.to, template: templateName, provider: provider.name, error: result.error },
          'Email delivery failed'
        );
      }

      return result;
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : 'Unknown email dispatch error';
      logEntry.deliveryStatus = 'FAILED';
      logEntry.errorDetails = errorMsg;
      await logEntry.save();

      logger.error({ err, recipient: message.to, template: templateName }, 'Email service dispatch exception');
      return {
        success: false,
        error: errorMsg,
        provider: provider.name
      };
    }
  }
}

