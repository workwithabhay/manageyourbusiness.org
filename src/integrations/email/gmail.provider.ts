import nodemailer, { Transporter } from 'nodemailer';
import { EmailMessage, EmailSendResult, IEmailProvider } from './email.provider';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';

export class GmailEmailProvider implements IEmailProvider {
  public readonly name = 'gmail';
  private transporter: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASSWORD
      },
      tls: {
        rejectUnauthorized: env.NODE_ENV === 'production'
      }
    });
  }

  public async sendEmail(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const from = `"${message.fromName || env.SMTP_FROM_NAME}" <${message.fromEmail || env.SMTP_FROM_EMAIL}>`;
      const info = await this.transporter.sendMail({
        from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments
      });

      return {
        success: true,
        messageId: info.messageId,
        provider: this.name
      };
    } catch (err: unknown) {
      const rawErrorMsg = err instanceof Error ? err.message : 'Unknown Gmail SMTP error';
      // Sanitize credentials or passwords from provider errors
      const errorMsg = rawErrorMsg
        .replace(/(?:password|pass|auth|token|secret)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]')
        .replace(/smtp:\/\/[^\s]+/gi, 'smtp://[REDACTED]');

      logger.error({ error: errorMsg, recipient: message.to }, 'Gmail SMTP delivery failed');
      return {
        success: false,
        error: errorMsg,
        provider: this.name
      };
    }
  }
}
