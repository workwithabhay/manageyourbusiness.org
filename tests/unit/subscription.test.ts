import { describe, it, expect } from 'vitest';
import { SaasPlanModel } from '../../src/modules/plans/plan.model';
import { PlanId } from '../../src/shared/enums/subscriptionStatus.enum';

describe('Unit Tests: SaaS Pricing Engine & Entitlements', () => {
  it('stores all plan prices in integer paise without floating point issues', async () => {
    const plans = await SaasPlanModel.find().sort({ displayOrder: 1 });
    expect(plans).toHaveLength(3);

    const starter = plans.find((p) => p.planId === PlanId.STARTER);
    const growth = plans.find((p) => p.planId === PlanId.GROWTH);
    const business = plans.find((p) => p.planId === PlanId.BUSINESS);

    expect(starter).toBeDefined();
    expect(starter!.amountPaise).toBe(29900); // ₹299
    expect(starter!.durationDays).toBe(30);
    expect(Number.isInteger(starter!.amountPaise)).toBe(true);

    expect(growth).toBeDefined();
    expect(growth!.amountPaise).toBe(79900); // ₹799
    expect(growth!.durationDays).toBe(90);
    expect(Number.isInteger(growth!.amountPaise)).toBe(true);

    expect(business).toBeDefined();
    expect(business!.amountPaise).toBe(109900); // ₹1,099
    expect(business!.durationDays).toBe(120);
    expect(Number.isInteger(business!.amountPaise)).toBe(true);
  });

  it('rejects floating-point monetary values in plan schema validation', async () => {
    const invalidPlan = new SaasPlanModel({
      planId: 'invalid-float-test',
      name: 'Invalid',
      description: 'Test',
      amountPaise: 299.99, // Invalid!
      durationDays: 30
    });

    let validationError: any = null;
    try {
      await invalidPlan.validate();
    } catch (err) {
      validationError = err;
    }

    expect(validationError).not.toBeNull();
    expect(validationError.errors.amountPaise).toBeDefined();
  });
});

