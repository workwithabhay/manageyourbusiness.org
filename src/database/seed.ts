import { PlanId } from '../shared/enums/subscriptionStatus.enum';
import { SaasPlanModel } from '../modules/plans/plan.model';
import { logger } from '../observability/logger';
import { DatabaseConnection } from '../config/database';

export const SEED_PLANS = [
  {
    planId: PlanId.STARTER,
    name: 'Starter',
    description: 'Essential membership & business operations for boutique facilities.',
    amountPaise: 29900, // ₹299
    currency: 'INR',
    durationDays: 30,
    features: [
      'Up to 100 active members',
      'Single branch management',
      'QR attendance check-in',
      'Automated expiry reminders',
      'Email customer notifications'
    ],
    entitlements: {
      maxMembers: 100,
      maxBranches: 1,
      customBranding: false,
      analyticsAccess: false,
      prioritySupport: false
    },
    isActive: true,
    displayOrder: 1
  },
  {
    planId: PlanId.GROWTH,
    name: 'Growth',
    description: 'Full-featured operational engine for expanding businesses.',
    amountPaise: 79900, // ₹799
    currency: 'INR',
    durationDays: 90,
    features: [
      'Up to 500 active members',
      'Up to 3 branches',
      'QR attendance & reviews',
      'Automated email & WhatsApp alerts',
      'Business analytics & reports',
      'Standard priority support'
    ],
    entitlements: {
      maxMembers: 500,
      maxBranches: 3,
      customBranding: true,
      analyticsAccess: true,
      prioritySupport: false
    },
    isActive: true,
    displayOrder: 2
  },
  {
    planId: PlanId.BUSINESS,
    name: 'Business',
    description: 'High-volume commercial platform for established enterprises and multi-unit chains.',
    amountPaise: 109900, // ₹1,099
    currency: 'INR',
    durationDays: 120,
    features: [
      'Up to 2,500 active members',
      'Unlimited branch management',
      'Advanced role-based staff management',
      'Google Review automation',
      'Executive analytics & ledger export',
      'Dedicated 24/7 priority support'
    ],
    entitlements: {
      maxMembers: 2500,
      maxBranches: 999,
      customBranding: true,
      analyticsAccess: true,
      prioritySupport: true
    },
    isActive: true,
    displayOrder: 3
  }
];

export async function seedSaasPlans(): Promise<void> {
  for (const planData of SEED_PLANS) {
    await SaasPlanModel.findOneAndUpdate(
      { planId: planData.planId },
      { $set: planData },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
    );
  }
  logger.info('SaaS plans seeded/verified successfully');
}

// Standalone execution runner
if (require.main === module) {
  (async () => {
    try {
      await DatabaseConnection.connect();
      await seedSaasPlans();
      await DatabaseConnection.disconnect();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Failed to seed plans');
      process.exit(1);
    }
  })();
}
