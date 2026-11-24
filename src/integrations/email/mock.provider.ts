import { EmailMessage, EmailSendResult, IEmailProvider } from './email.provider';

/**
 * Mock email provider for unit and integration testing without actual external network calls
 */
export class MockEmailProvider implements IEmailProvider {
  public readonly name = 'mock';
  public sentEmails: EmailMessage[] = [];

  public async sendEmail(message: EmailMessage): Promise<EmailSendResult> {
    this.sentEmails.push(message);
    return {
      success: true,
      messageId: `mock-msg-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      provider: this.name
    };
  }

  public clear(): void {
    this.sentEmails = [];
  }
}

