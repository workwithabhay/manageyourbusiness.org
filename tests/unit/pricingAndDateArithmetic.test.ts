import { DateArithmetic } from '../../src/shared/utils/dateArithmetic';
import { PlanDurationUnit } from '../../src/shared/enums/membershipPlan.enum';
import { PricingCalculationService } from '../../src/modules/customer-memberships/pricingCalculation.service';
import { DiscountType } from '../../src/shared/enums/customerMembership.enum';
import { CustomChargeType } from '../../src/shared/enums/customCharge.enum';
import { ValidationError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

describe('Unit: DateArithmetic & PricingCalculationService', () => {
  describe('DateArithmetic Engine', () => {
    it('accurately identifies leap years', () => {
      expect(DateArithmetic.isLeapYear(2024)).toBe(true);
      expect(DateArithmetic.isLeapYear(2020)).toBe(true);
      expect(DateArithmetic.isLeapYear(2000)).toBe(true);
      expect(DateArithmetic.isLeapYear(2026)).toBe(false);
      expect(DateArithmetic.isLeapYear(2025)).toBe(false);
      expect(DateArithmetic.isLeapYear(1900)).toBe(false);
    });

    it('returns exact days in each month for leap and non-leap years', () => {
      // February: month index 1
      expect(DateArithmetic.getDaysInMonth(2024, 1)).toBe(29);
      expect(DateArithmetic.getDaysInMonth(2025, 1)).toBe(28);
      expect(DateArithmetic.getDaysInMonth(2026, 1)).toBe(28);

      // Months with 31 days
      expect(DateArithmetic.getDaysInMonth(2026, 0)).toBe(31); // Jan
      expect(DateArithmetic.getDaysInMonth(2026, 2)).toBe(31); // Mar
      expect(DateArithmetic.getDaysInMonth(2026, 4)).toBe(31); // May
      expect(DateArithmetic.getDaysInMonth(2026, 6)).toBe(31); // Jul
      expect(DateArithmetic.getDaysInMonth(2026, 7)).toBe(31); // Aug
      expect(DateArithmetic.getDaysInMonth(2026, 9)).toBe(31); // Oct
      expect(DateArithmetic.getDaysInMonth(2026, 11)).toBe(31); // Dec

      // Months with 30 days
      expect(DateArithmetic.getDaysInMonth(2026, 3)).toBe(30); // Apr
      expect(DateArithmetic.getDaysInMonth(2026, 5)).toBe(30); // Jun
      expect(DateArithmetic.getDaysInMonth(2026, 8)).toBe(30); // Sep
      expect(DateArithmetic.getDaysInMonth(2026, 10)).toBe(30); // Nov
    });

    it('correctly adds days to a date', () => {
      const start = new Date(Date.UTC(2026, 0, 15, 10, 0, 0));
      const end = DateArithmetic.addDuration(start, 10, PlanDurationUnit.DAYS);
      expect(end.toISOString()).toBe(new Date(Date.UTC(2026, 0, 25, 10, 0, 0)).toISOString());
    });

    it('handles month-end clamping when adding months (Jan 31 -> Feb 28 / Feb 29)', () => {
      // Non-leap year: Jan 31, 2025 + 1 month = Feb 28, 2025
      const jan31NonLeap = new Date(Date.UTC(2025, 0, 31, 12, 0, 0));
      const febResultNonLeap = DateArithmetic.addDuration(jan31NonLeap, 1, PlanDurationUnit.MONTHS);
      expect(febResultNonLeap.getUTCFullYear()).toBe(2025);
      expect(febResultNonLeap.getUTCMonth()).toBe(1); // February
      expect(febResultNonLeap.getUTCDate()).toBe(28);

      // Leap year: Jan 31, 2024 + 1 month = Feb 29, 2024
      const jan31Leap = new Date(Date.UTC(2024, 0, 31, 12, 0, 0));
      const febResultLeap = DateArithmetic.addDuration(jan31Leap, 1, PlanDurationUnit.MONTHS);
      expect(febResultLeap.getUTCFullYear()).toBe(2024);
      expect(febResultLeap.getUTCMonth()).toBe(1); // February
      expect(febResultLeap.getUTCDate()).toBe(29);

      // March 31 + 1 month = April 30 (clamped from 31 to 30)
      const mar31 = new Date(Date.UTC(2026, 2, 31, 10, 0, 0));
      const aprResult = DateArithmetic.addDuration(mar31, 1, PlanDurationUnit.MONTHS);
      expect(aprResult.getUTCMonth()).toBe(3); // April
      expect(aprResult.getUTCDate()).toBe(30);
    });

    it('handles year-end transition when adding months (Nov + 3 months -> Feb)', () => {
      const nov15 = new Date(Date.UTC(2025, 10, 15, 0, 0, 0));
      const feb15 = DateArithmetic.addDuration(nov15, 3, PlanDurationUnit.MONTHS);
      expect(feb15.getUTCFullYear()).toBe(2026);
      expect(feb15.getUTCMonth()).toBe(1); // February
      expect(feb15.getUTCDate()).toBe(15);
    });

    it('handles leap-day leap year transition when adding years (Feb 29 -> Feb 28)', () => {
      const leapDay = new Date(Date.UTC(2024, 1, 29, 0, 0, 0));
      const oneYearLater = DateArithmetic.addDuration(leapDay, 1, PlanDurationUnit.YEARS);
      expect(oneYearLater.getUTCFullYear()).toBe(2025);
      expect(oneYearLater.getUTCMonth()).toBe(1);
      expect(oneYearLater.getUTCDate()).toBe(28); // Clamped to 28
    });

    it('calculates invoice due date accurately', () => {
      const issueDate = new Date(Date.UTC(2026, 4, 1, 10, 0, 0));
      const dueDate = DateArithmetic.calculateDueDate(issueDate, 7);
      expect(dueDate.toISOString()).toBe(new Date(Date.UTC(2026, 4, 8, 10, 0, 0)).toISOString());
    });
  });

  describe('PricingCalculationService', () => {
    it('calculates base price correctly without charges or discounts', () => {
      const res = PricingCalculationService.calculate({
        basePrice: 500000 // 5,000.00 INR (500000 paise)
      });

      expect(res.basePrice).toBe(500000);
      expect(res.chargesTotal).toBe(0);
      expect(res.subtotal).toBe(500000);
      expect(res.discountAmount).toBe(0);
      expect(res.taxAmount).toBe(0);
      expect(res.totalAmount).toBe(500000);
      expect(res.currency).toBe('INR');
    });

    it('accurately aggregates custom charges to subtotal', () => {
      const res = PricingCalculationService.calculate({
        basePrice: 500000,
        customCharges: [
          { name: 'Admission Fee', amount: 50000, type: CustomChargeType.ONE_TIME },
          { name: 'Locker Rental', amount: 30000, type: CustomChargeType.RECURRING }
        ]
      });

      expect(res.chargesTotal).toBe(80000);
      expect(res.subtotal).toBe(580000);
      expect(res.totalAmount).toBe(580000);
    });

    it('applies fixed discount in minor units', () => {
      const res = PricingCalculationService.calculate({
        basePrice: 500000,
        customCharges: [{ name: 'Locker', amount: 50000 }],
        discount: {
          type: DiscountType.FIXED,
          value: 70000 // 700 INR discount
        }
      });

      expect(res.subtotal).toBe(550000);
      expect(res.discountAmount).toBe(70000);
      expect(res.taxableAmount).toBe(480000);
      expect(res.totalAmount).toBe(480000);
    });

    it('applies percentage discount with deterministic integer rounding', () => {
      const res = PricingCalculationService.calculate({
        basePrice: 499900, // 4999 INR
        discount: {
          type: DiscountType.PERCENTAGE,
          value: 15 // 15% discount
        }
      });

      // 499900 * 0.15 = 74985
      expect(res.discountAmount).toBe(74985);
      expect(res.taxableAmount).toBe(424915);
      expect(res.totalAmount).toBe(424915);
    });

    it('applies tax percentage on post-discount taxable amount', () => {
      const res = PricingCalculationService.calculate({
        basePrice: 100000, // 1000 INR
        discount: {
          type: DiscountType.FIXED,
          value: 20000 // 200 INR discount
        },
        taxRatePercentage: 18 // 18% GST
      });

      // Subtotal = 100000, discount = 20000 -> Taxable = 80000
      // 18% of 80000 = 14400
      expect(res.taxableAmount).toBe(80000);
      expect(res.taxAmount).toBe(14400);
      expect(res.totalAmount).toBe(94400);
    });

    it('rejects fixed discount exceeding subtotal', () => {
      expect(() => {
        PricingCalculationService.calculate({
          basePrice: 50000,
          discount: {
            type: DiscountType.FIXED,
            value: 60000
          }
        });
      }).toThrow(ValidationError);
    });

    it('rejects percentage discount greater than 100%', () => {
      expect(() => {
        PricingCalculationService.calculate({
          basePrice: 50000,
          discount: {
            type: DiscountType.PERCENTAGE,
            value: 105
          }
        });
      }).toThrow(ValidationError);
    });

    it('rejects negative base prices or floating point minor units', () => {
      expect(() => {
        PricingCalculationService.calculate({
          basePrice: -500
        });
      }).toThrow(ValidationError);

      expect(() => {
        PricingCalculationService.calculate({
          basePrice: 500.5
        });
      }).toThrow(ValidationError);
    });

    it('rejects currency mismatch between base price and custom charge', () => {
      expect(() => {
        PricingCalculationService.calculate({
          basePrice: 100000,
          currency: 'INR',
          customCharges: [
            { name: 'USD Charge', amount: 5000, currency: 'USD' }
          ]
        });
      }).toThrow(ValidationError);
    });
  });
});

