import { PlanDurationUnit } from '../enums/membershipPlan.enum';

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
}

