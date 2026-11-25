import { PlanDurationUnit, BillingInterval } from '../enums/membershipPlan.enum';

export class DateArithmetic {
  /**
   * Returns whether a given year is a leap year.
   */
  public static isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  /**
   * Returns the exact number of days in a given month (0 = January, 11 = December).
   */
  public static getDaysInMonth(year: number, month: number): number {
    const daysInMonths = [31, this.isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return daysInMonths[month];
  }

  /**
   * Deterministically adds a duration to a start date.
   * Handles variable month lengths, leap years, and month-end dates accurately in UTC.
   * E.g. Jan 31 + 1 month -> Feb 28 (or Feb 29 in leap year).
   */
  public static addDuration(
    startDate: Date,
    duration: number,
    unit: PlanDurationUnit
  ): Date {
    const year = startDate.getUTCFullYear();
    const month = startDate.getUTCMonth();
    const day = startDate.getUTCDate();
    const hours = startDate.getUTCHours();
    const minutes = startDate.getUTCMinutes();
    const seconds = startDate.getUTCSeconds();
    const ms = startDate.getUTCMilliseconds();

    if (unit === PlanDurationUnit.DAYS) {
      const result = new Date(startDate.getTime());
      result.setUTCDate(result.getUTCDate() + duration);
      return result;
    }

    if (unit === PlanDurationUnit.MONTHS) {
      const totalMonths = month + duration;
      const targetYear = year + Math.floor(totalMonths / 12);
      const targetMonth = ((totalMonths % 12) + 12) % 12;

      // Handle month-end clamping (e.g. Jan 31 + 1 month = Feb 28/29)
      const maxDaysInTargetMonth = this.getDaysInMonth(targetYear, targetMonth);
      const targetDay = Math.min(day, maxDaysInTargetMonth);

      return new Date(Date.UTC(targetYear, targetMonth, targetDay, hours, minutes, seconds, ms));
    }

    if (unit === PlanDurationUnit.YEARS) {
      const targetYear = year + duration;
      const maxDaysInMonth = this.getDaysInMonth(targetYear, month);
      const targetDay = Math.min(day, maxDaysInMonth);

      return new Date(Date.UTC(targetYear, month, targetDay, hours, minutes, seconds, ms));
    }

    throw new Error(`Unsupported duration unit: ${unit}`);
  }

  /**
   * Deterministically calculates invoice due date.
   */
  public static calculateDueDate(issueDate: Date, paymentTermsDays: number = 0): Date {
    const due = new Date(issueDate.getTime());
    due.setUTCDate(due.getUTCDate() + paymentTermsDays);
    return due;
  }

  /**
   * Calculates the end date for period k (1-indexed) anchored to the original membership startDate.
   * Eliminates calendar drift when month ends are clamped (e.g. Jan 31 -> Feb 28 -> Mar 31).
   */
  public static calculateAnchoredPeriodEnd(
    startDate: Date,
    periodIndex: number,
    interval: BillingInterval,
    maxEndDate: Date
  ): Date {
    let periodEnd: Date;
    switch (interval) {
      case BillingInterval.MONTHLY:
        periodEnd = this.addDuration(startDate, periodIndex, PlanDurationUnit.MONTHS);
        break;
      case BillingInterval.QUARTERLY:
        periodEnd = this.addDuration(startDate, periodIndex * 3, PlanDurationUnit.MONTHS);
        break;
      case BillingInterval.YEARLY:
        periodEnd = this.addDuration(startDate, periodIndex, PlanDurationUnit.YEARS);
        break;
      case BillingInterval.EVERY_30_DAYS:
      case BillingInterval.CUSTOM:
        periodEnd = this.addDuration(startDate, periodIndex * 30, PlanDurationUnit.DAYS);
        break;
      case BillingInterval.ONCE:
      default:
        periodEnd = new Date(maxEndDate.getTime());
        break;
    }

    if (periodEnd.getTime() > maxEndDate.getTime()) {
      return new Date(maxEndDate.getTime());
    }
    return periodEnd;
  }

  /**
   * Calculates the start and end dates for period periodIndex (1-indexed) of a membership.
   */
  public static calculatePeriodDates(
    startDate: Date,
    periodIndex: number,
    interval: BillingInterval,
    maxEndDate: Date
  ): { startDate: Date; endDate: Date } {
    if (interval === BillingInterval.ONCE || periodIndex <= 1) {
      return {
        startDate: new Date(startDate.getTime()),
        endDate: this.calculateAnchoredPeriodEnd(startDate, 1, interval, maxEndDate)
      };
    }

    const pStart = this.calculateAnchoredPeriodEnd(startDate, periodIndex - 1, interval, maxEndDate);
    const pEnd = this.calculateAnchoredPeriodEnd(startDate, periodIndex, interval, maxEndDate);

    return {
      startDate: pStart,
      endDate: pEnd
    };
  }

  /**
   * Calculates the end date for a given billing interval starting at startDate, clamped to maxEndDate.
   */
  public static calculateBillingPeriodEnd(
    startDate: Date,
    interval: BillingInterval,
    maxEndDate: Date
  ): Date {
    return this.calculateAnchoredPeriodEnd(startDate, 1, interval, maxEndDate);
  }

  /**
   * Calculates total number of billing periods between startDate and maxEndDate for a given interval.
   */
  public static calculateTotalPeriods(
    startDate: Date,
    maxEndDate: Date,
    interval: BillingInterval
  ): number {
    if (interval === BillingInterval.ONCE) return 1;

    let periodIndex = 1;
    while (periodIndex <= 1200) {
      const periodEnd = this.calculateAnchoredPeriodEnd(startDate, periodIndex, interval, maxEndDate);
      if (periodEnd.getTime() >= maxEndDate.getTime()) {
        return periodIndex;
      }
      periodIndex++;
    }

    return Math.max(1, periodIndex);
  }
}

