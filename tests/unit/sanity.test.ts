import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import { SaasPlanModel } from '../../src/modules/plans/plan.model';

describe('Sanity & Environment Setup', () => {
  it('connects to in-memory mongodb and seeds plans', async () => {
    expect(mongoose.connection.readyState).toBe(1);
    const plans = await SaasPlanModel.find();
    expect(plans.length).toBe(3);
  });
});

