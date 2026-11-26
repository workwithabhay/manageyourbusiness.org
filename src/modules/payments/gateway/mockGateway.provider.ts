import crypto from 'crypto';
import { PaymentGatewayProviderName, PaymentStatus } from '../../../shared/enums/payment.enum';
import {
  ICreateOrderInput,
  IGatewayOrderResult,
  IParsedWebhookEvent,
  IPaymentGatewayProvider,
  IVerifyPaymentSignatureInput,
  IVerifyWebhookSignatureInput
} from './paymentGateway.interface';

export class MockGatewayProvider implements IPaymentGatewayProvider {
  public readonly name = PaymentGatewayProviderName.MOCK;
  private secret: string;

  constructor(secret = 'mock_secret_key_1234567890') {
    this.secret = secret;
  }

  public async createOrder(input: ICreateOrderInput): Promise<IGatewayOrderResult> {
    const orderId = `order_mock_${crypto.randomBytes(6).toString('hex')}`;
    return {
      orderId,
      amount: input.amount,
      currency: input.currency || 'INR',
      status: 'created',
      rawResponse: {
        id: orderId,
        amount: input.amount,
        currency: input.currency || 'INR',
        receipt: input.receipt,
        status: 'created',
        mock: true
      }
    };
  }

  public verifyPaymentSignature(input: IVerifyPaymentSignatureInput): boolean {
    const secret = input.secret || this.secret;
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
    const secret = input.secret || this.secret;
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

