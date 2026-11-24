export interface EmailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromName?: string;
  fromEmail?: string;
  attachments?: EmailAttachment[];
}

export interface EmailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  provider: 'gmail' | 'zepto' | 'mock';
}

export interface IEmailProvider {
  readonly name: 'gmail' | 'zepto' | 'mock';
  sendEmail(message: EmailMessage): Promise<EmailSendResult>;
}

