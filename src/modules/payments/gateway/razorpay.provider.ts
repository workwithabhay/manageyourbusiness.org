import crypto from 'crypto';
import { env } from '../../../config/env';
import { PaymentGatewayProviderName, PaymentStatus } from '../../../shared/enums/payment.enum';
import { AppError } from '../../../shared/errors/appError';
import { ErrorCodes } from '../../../shared/errors/errorCodes';
import {
  ICreateOrderInput,
  IGatewayOrderResult,
  IParsedWebhookEvent,
  IPaymentGatewayProvider,
  IVerifyPaymentSignatureInput,
  IVerifyWebhookSignatureInput
} from './paymentGateway.interface';

export class RazorpayProvider implements IPaymentGatewayProvider {
  public readonly name = PaymentGatewayProviderName.RAZORPAY;

  private keyId: string;
  private keySecret: string;
  private webhookSecret: string;

  constructor(customConfig?: { keyId?: string; keySecret?: string; webhookSecret?: string }) {
    this.keyId = customConfig?.keyId || env.RAZORPAY_KEY_ID || '';
    this.keySecret = customConfig?.keySecret || env.RAZORPAY_KEY_SECRET || '';
    this.webhookSecret = customConfig?.webhookSecret || env.RAZORPAY_WEBHOOK_SECRET || '';
  }

  public async createOrder(input: ICreateOrderInput): Promise<IGatewayOrderResult> {
    const currency = input.currency || 'INR';
    if (!this.keyId || !this.keySecret) {
      // Deterministic fallback for test / unconfigured development
      const mockOrderId = `order_${crypto.randomBytes(8).toString('hex')}`;
      return {
        orderId: mockOrderId,
        amount: input.amount,
        currency,
        status: 'created',
        rawResponse: {
          id: mockOrderId,
          entity: 'order',
          amount: input.amount,
          currency,
          receipt: input.receipt,
          status: 'created',
          notes: input.notes
        }
      };
    }

    try {
      const auth = Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64');
      const response = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${auth}`
        },
        body: JSON.stringify({
          amount: input.amount,
          currency,
          receipt: input.receipt,
          notes: input.notes
        })
      });

      const data: any = await response.json();
      if (!response.ok) {
        throw new AppError(
          400,
          data?.error?.description || 'Razorpay order creation failed',
          ErrorCodes.PAYMENT_GATEWAY_ERROR
        );
      }

      return {
        orderId: data.id,
        amount: data.amount,
        currency: data.currency,
        status: data.status,
        rawResponse: data
      };
    } catch (err: any) {
      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError(
        502,
        `Razorpay API request error: ${err.message}`,
        ErrorCodes.PAYMENT_GATEWAY_ERROR
      );
    }
  }

  public verifyPaymentSignature(input: IVerifyPaymentSignatureInput): boolean {
    const secret = input.secret || this.keySecret;
    if (!secret) {
      return false;
    }
    const payload = `${input.orderId}|${input.paymentId}`;
    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(payload)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const actualBuf = Buffer.from(input.signature, 'utf8');

    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  public verifyWebhookSignature(input: IVerifyWebhookSignatureInput): boolean {
    const secret = input.secret || this.webhookSecret;
    if (!secret) {
      return false;
    }

    const rawBodyBuffer = Buffer.isBuffer(input.rawBody)
      ? input.rawBody
      : Buffer.from(input.rawBody, 'utf8');

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(rawBodyBuffer)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    const actualBuf = Buffer.from(input.signature, 'utf8');

    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  public parseWebhookPayload(body: any): IParsedWebhookEvent {
    const event = body?.event || '';
    const paymentEntity = body?.payload?.payment?.entity;
    const orderEntity = body?.payload?.order?.entity;

    const orderId = paymentEntity?.order_id || orderEntity?.id;
    const paymentId = paymentEntity?.id;
    const amount = paymentEntity?.amount || orderEntity?.amount;
    const currency = paymentEntity?.currency || orderEntity?.currency || 'INR';

    let status: PaymentStatus = PaymentStatus.PENDING;
    if (event === 'payment.captured' || event === 'order.paid') {
      status = PaymentStatus.SUCCESS;
    } else if (event === 'payment.failed') {
      status = PaymentStatus.FAILED;
    }

    return {
      event,
      orderId,
      paymentId,
      amount,
      currency,
      status,
      payload: body?.payload || {},
      rawEvent: body
    };
  }
}
