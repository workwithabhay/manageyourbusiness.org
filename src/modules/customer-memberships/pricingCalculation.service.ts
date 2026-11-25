import { DiscountType } from '../../shared/enums/customerMembership.enum';
import { CustomChargeType } from '../../shared/enums/customCharge.enum';
import { ValidationError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export interface IChargeItemInput {
  name: string;
  amount: number; // Integer minor units (e.g. paise)
  type?: CustomChargeType;
  currency?: string;
}

export interface IDiscountInput {
  type: DiscountType;
  value: number; // For FIXED: minor units. For PERCENTAGE: integer/float 0-100
  reason?: string;
}

export interface IPricingCalculationInput {
  basePrice: number; // Integer minor units
  customCharges?: IChargeItemInput[];
  discount?: IDiscountInput;
  taxRatePercentage?: number; // e.g. 18 for 18% GST (default 0)
  currency?: string;
}

export interface IPricingCalculationResult {
  basePrice: number;
  chargesTotal: number;
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
}

export class PricingCalculationService {
  /**
   * Authoritative server-side price calculation in integer minor units.
   */
  public static calculate(input: IPricingCalculationInput): IPricingCalculationResult {
    const currency = input.currency || 'INR';

    // 1. Validate Base Price
    if (!Number.isInteger(input.basePrice) || input.basePrice < 0) {
      throw new ValidationError('Base price must be a non-negative integer in minor units.', {
        code: ErrorCodes.PRICING_CALCULATION_ERROR,
        field: 'basePrice'
      });
    }

    // 2. Calculate Charges Total
    let chargesTotal = 0;
    if (input.customCharges && input.customCharges.length > 0) {
      for (const charge of input.customCharges) {
        if (!Number.isInteger(charge.amount) || charge.amount < 0) {
          throw new ValidationError(`Custom charge '${charge.name}' must have a non-negative integer amount.`, {
            code: ErrorCodes.PRICING_CALCULATION_ERROR,
            field: 'customCharges'
          });
        }
        if (charge.currency && charge.currency !== currency) {
          throw new ValidationError(
            `Currency mismatch in custom charge '${charge.name}': expected ${currency}, got ${charge.currency}.`,
            { code: ErrorCodes.CURRENCY_MISMATCH }
          );
        }
        chargesTotal += charge.amount;
      }
    }

    const subtotal = input.basePrice + chargesTotal;

    // 3. Calculate Discount
    let discountAmount = 0;
    if (input.discount) {
      if (input.discount.value < 0) {
        throw new ValidationError('Discount value cannot be negative.', {
          code: ErrorCodes.PRICING_CALCULATION_ERROR,
          field: 'discount.value'
        });
      }

      if (input.discount.type === DiscountType.PERCENTAGE) {
        if (input.discount.value > 100) {
          throw new ValidationError('Percentage discount cannot exceed 100%.', {
            code: ErrorCodes.DISCOUNT_EXCEEDS_TOTAL,
            field: 'discount.value'
          });
        }
        discountAmount = Math.round((subtotal * input.discount.value) / 100);
      } else if (input.discount.type === DiscountType.FIXED) {
        if (!Number.isInteger(input.discount.value)) {
          throw new ValidationError('Fixed discount must be an integer in minor units.', {
            code: ErrorCodes.PRICING_CALCULATION_ERROR,
            field: 'discount.value'
          });
        }
        if (input.discount.value > subtotal) {
          throw new ValidationError('Fixed discount amount cannot exceed the subtotal.', {
            code: ErrorCodes.DISCOUNT_EXCEEDS_TOTAL,
            field: 'discount.value'
          });
        }
        discountAmount = input.discount.value;
      }
    }

    const taxableAmount = Math.max(0, subtotal - discountAmount);

    // 4. Calculate Tax
    let taxAmount = 0;
    const taxRate = input.taxRatePercentage || 0;
    if (taxRate < 0 || taxRate > 100) {
      throw new ValidationError('Tax rate percentage must be between 0 and 100.', {
        code: ErrorCodes.PRICING_CALCULATION_ERROR,
        field: 'taxRatePercentage'
      });
    }
    if (taxRate > 0) {
      taxAmount = Math.round((taxableAmount * taxRate) / 100);
    }

    // 5. Final Total
    const totalAmount = taxableAmount + taxAmount;

    return {
      basePrice: input.basePrice,
      chargesTotal,
      subtotal,
      discountAmount,
      taxableAmount,
      taxAmount,
      totalAmount,
      currency
    };
  }
}

