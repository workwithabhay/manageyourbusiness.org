import { EmailMessage, EmailSendResult, IEmailProvider } from './email.provider';
import { env } from '../../config/env';
import { logger } from '../../observability/logger';

/**
 * ZeptoMail API Provider (Ready for zero-code-change switchover in production)
 */
export class ZeptoEmailProvider implements IEmailProvider {
  public readonly name = 'zepto';

  public async sendEmail(message: EmailMessage): Promise<EmailSendResult> {
    try {
      if (!env.ZEPTO_SEND_MAIL_TOKEN) {
        throw new Error('ZEPTO_SEND_MAIL_TOKEN is not configured');
      }

      const apiUrl = env.ZEPTO_API_URL || 'https://api.zeptomail.in/v1.1/email';
      const bounceAddress = env.ZEPTO_BOUNCE_ADDRESS || 'bounce@mbackend.com';

      const payload = {
        bounce_address: bounceAddress,
        from: {
          address: message.fromEmail || env.SMTP_FROM_EMAIL,
          name: message.fromName || env.SMTP_FROM_NAME
        },
        to: [
          {
            email_address: {
              address: message.to
            }
          }
        ],
        subject: message.subject,
        htmlbody: message.html,
        textbody: message.text
      };

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Zoho-enczapikey ${env.ZEPTO_SEND_MAIL_TOKEN}`
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`ZeptoMail API error: ${response.status} - ${text}`);
      }

      const data = (await response.json()) as { data?: Array<{ message_id: string }> };
      const messageId = data?.data?.[0]?.message_id || 'zepto-success';

      return {
        success: true,
        messageId,
        provider: this.name
      };
    } catch (err: unknown) {
      const rawErrorMsg = err instanceof Error ? err.message : 'Unknown ZeptoMail error';
      const errorMsg = rawErrorMsg
        .replace(/(?:token|auth|key|secret)\s*[:=]\s*[^\s,;]+/gi, '$1: [REDACTED]')
        .replace(/Zoho-enczapikey\s+[^\s]+/gi, 'Zoho-enczapikey [REDACTED]');

      logger.error({ error: errorMsg, recipient: message.to }, 'ZeptoMail delivery failed');
      return {
        success: false,
        error: errorMsg,
        provider: this.name
      };
    }
  }
}

