import { PaymentGatewayProviderName } from '../../../shared/enums/payment.enum';
import { IPaymentGatewayProvider } from './paymentGateway.interface';
import { RazorpayProvider } from './razorpay.provider';
import { MockGatewayProvider } from './mockGateway.provider';

export class PaymentGatewayFactory {
  private static instances: Map<PaymentGatewayProviderName, IPaymentGatewayProvider> = new Map();

  public static getProvider(name?: PaymentGatewayProviderName): IPaymentGatewayProvider {
    const providerName = name || PaymentGatewayProviderName.RAZORPAY;

    if (!this.instances.has(providerName)) {
      if (providerName === PaymentGatewayProviderName.MOCK) {
        this.instances.set(providerName, new MockGatewayProvider());
      } else {
        this.instances.set(providerName, new RazorpayProvider());
      }
    }

    return this.instances.get(providerName)!;
  }

  public static registerProvider(name: PaymentGatewayProviderName, provider: IPaymentGatewayProvider): void {
    this.instances.set(name, provider);
  }

  public static reset(): void {
    this.instances.clear();
  }
}
