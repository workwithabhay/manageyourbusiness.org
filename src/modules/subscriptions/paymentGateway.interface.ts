export interface CreateOrderParams {
  tenantId: string;
  planId: string;
  amountPaise: number;
  currency: string;
  receipt: string;
  notes?: Record<string, string>;
}

export interface OrderResult {
  orderId: string;
  amountPaise: number;
  currency: string;
  provider: string;
  status: 'CREATED' | 'FAILED';
}

export interface VerifyPaymentParams {
  orderId: string;
  paymentId: string;
  signature: string;
}

export interface VerificationResult {
  isValid: boolean;
  paymentId: string;
  orderId: string;
  amountPaise?: number;
}

/**
 * PaymentGateway abstraction interface.
 * Prepares the architecture for Razorpay or Stripe integration in Phase 2
 * without touching core subscription or entitlement logic.
 */
export interface IPaymentGateway {
  readonly providerName: string;
  createOrder(params: CreateOrderParams): Promise<OrderResult>;
  verifyPayment(params: VerifyPaymentParams): Promise<VerificationResult>;
}

