import { PaymentGatewayProviderName, PaymentStatus } from '../../../shared/enums/payment.enum';

export interface ICreateOrderInput {
  amount: number; // Integer minor units (paise)
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface IGatewayOrderResult {
  orderId: string;
  amount: number; // Integer minor units (paise)
  currency: string;
  status: string;
  rawResponse?: Record<string, unknown>;
}

export interface IVerifyPaymentSignatureInput {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}

export interface IVerifyWebhookSignatureInput {
  rawBody: Buffer | string;
  signature: string;
  secret?: string;
}

export interface IParsedWebhookEvent {
  event: string;
  orderId?: string;
  paymentId?: string;
  amount?: number; // Integer minor units (paise)
  currency?: string;
  status?: PaymentStatus;
  payload: Record<string, unknown>;
  rawEvent?: unknown;
}

export interface IPaymentGatewayProvider {
  name: PaymentGatewayProviderName;
  createOrder(input: ICreateOrderInput): Promise<IGatewayOrderResult>;
  verifyPaymentSignature(input: IVerifyPaymentSignatureInput): boolean;
  verifyWebhookSignature(input: IVerifyWebhookSignatureInput): boolean;
  parseWebhookPayload(body: any): IParsedWebhookEvent;
}

