import mongoose from 'mongoose';
import { TenantModel } from '../tenants/tenant.model';
import { CustomerModel } from '../customers/customer.model';
import { SaasSubscriptionModel } from '../subscriptions/subscription.model';
import { SaasPlanModel } from '../plans/plan.model';
import { PaymentModel } from '../payments/payment.model';
import { SubscriptionEventModel } from '../subscriptions/subscriptionEvent.model';
import { WebhookEventModel } from '../payments/webhookEvent.model';
import { AuditLogModel } from '../../shared/audit/auditLog.model';
import { DatabaseConnection } from '../../config/database';
import { PaymentStatus } from '../../shared/enums/payment.enum';
import { SubscriptionStatus, PlanType } from '../../shared/enums/subscriptionStatus.enum';
import { TenantStatus } from '../../shared/enums/tenantStatus.enum';
import { CustomerStatus } from '../../shared/enums/customerStatus.enum';

export interface IPlatformAnalyticsQuery {
  startDate?: string;
  endDate?: string;
  category?: string;
  planTier?: string;
}

export class SuperAdminDashboardService {
  /**
   * Generates comprehensive platform-wide dashboard overview metrics across:
   * 1. Business & Tenant Overview
   * 2. Customer Aggregates
   * 3. SaaS Subscription Health & Conversion
   * 4. Verified Revenue (Customer vs Platform Subscription, Integer Paise)
   * 5. Operational & Security Health Indicators
   */
  public static async getDashboardOverview() {
    const now = new Date();
    const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    // Parallel fetch for optimal latency
    const [
      totalBusinesses,
      activeBusinesses,
      suspendedBusinesses,
      cancelledBusinesses,
      businessesByCategoryRaw,
      businessesByPlanRaw,
      businessGrowthRaw,
      totalCustomers,
      activeCustomers,
      inactiveCustomers,
      defaulterCustomers,
      customerGrowthRaw,
      activeSubscriptions,
      trialSubscriptions,
      expiredSubscriptions,
      suspendedSubscriptions,
      upcomingExpirationsDocs,
      paidSubscriptionsCount,
      totalSubscriptionsCount,
      customerPaymentTotalsRaw,
      paymentMethodsRaw,
      monthlyCustomerRevenueRaw,
      subscriptionRevenueRaw,
      failedWebhooksCount,
      recentSecurityEvents,
      recentAdminActions
    ] = await Promise.all([
      TenantModel.countDocuments(),
      TenantModel.countDocuments({ status: TenantStatus.ACTIVE }),
      TenantModel.countDocuments({ status: TenantStatus.SUSPENDED }),
      TenantModel.countDocuments({ status: TenantStatus.ARCHIVED }),
      TenantModel.aggregate([
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      SaasSubscriptionModel.aggregate([
        { $group: { _id: '$planId', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      TenantModel.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' }
            },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } }
      ]),
      CustomerModel.countDocuments(),
      CustomerModel.countDocuments({ status: CustomerStatus.ACTIVE } as any),
      CustomerModel.countDocuments({ status: CustomerStatus.INACTIVE } as any),
      CustomerModel.countDocuments({ isDefaulter: true }),
      CustomerModel.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' }
            },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } }
      ]),
      SaasSubscriptionModel.countDocuments({ status: SubscriptionStatus.ACTIVE }),
      SaasSubscriptionModel.countDocuments({ status: SubscriptionStatus.TRIAL }),
      SaasSubscriptionModel.countDocuments({ status: SubscriptionStatus.EXPIRED }),
      SaasSubscriptionModel.countDocuments({ status: SubscriptionStatus.SUSPENDED }),
      SaasSubscriptionModel.find({
        status: { $in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIAL] },
        currentPeriodEnd: { $gte: now, $lte: sevenDaysFromNow }
      })
        .populate('tenantId', 'name slug category')
        .limit(10),
      SaasSubscriptionModel.countDocuments({ planType: PlanType.PAID, status: SubscriptionStatus.ACTIVE }),
      SaasSubscriptionModel.countDocuments(),
      PaymentModel.aggregate([
        {
          $match: {
            status: {
              $in: [
                PaymentStatus.SUCCESS,
                PaymentStatus.PARTIALLY_REFUNDED,
                PaymentStatus.REFUNDED
              ]
            }
          }
        },
        {
          $group: {
            _id: null,
            totalCollectedPaise: { $sum: '$totalAmount' },
            totalRefundedPaise: { $sum: '$refundedAmount' }
          }
        }
      ]),
      PaymentModel.aggregate([
        {
          $match: {
            status: {
              $in: [
                PaymentStatus.SUCCESS,
                PaymentStatus.PARTIALLY_REFUNDED,
                PaymentStatus.REFUNDED
              ]
            }
          }
        },
        {
          $group: {
            _id: '$method',
            count: { $sum: 1 },
            totalPaise: { $sum: '$totalAmount' }
          }
        },
        { $sort: { totalPaise: -1 } }
      ]),
      PaymentModel.aggregate([
        {
          $match: {
            status: PaymentStatus.SUCCESS,
            paymentDate: { $gte: sixMonthsAgo }
          }
        },
        {
          $group: {
            _id: {
              year: { $year: '$paymentDate' },
              month: { $month: '$paymentDate' }
            },
            collectedPaise: { $sum: '$totalAmount' },
            refundedPaise: { $sum: '$refundedAmount' }
          }
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } }
      ]),
      SubscriptionEventModel.aggregate([
        {
          $match: {
            eventType: { $in: ['SUBSCRIPTION_PAYMENT_SUCCESS', 'SUBSCRIPTION_UPGRADED'] },
            'metadata.amountPaise': { $gt: 0 }
          }
        },
        {
          $group: {
            _id: null,
            totalPaise: { $sum: '$metadata.amountPaise' }
          }
        }
      ]),
      WebhookEventModel.countDocuments({ status: 'FAILED' }),
      AuditLogModel.find({
        action: { $regex: '^(AUTH_|TENANT_SUSPENDED|SUPER_ADMIN)' }
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .select('-metadata.token -metadata.password -metadata.otp -metadata.secret'),
      AuditLogModel.find({ actorType: 'SUPER_ADMIN' })
        .sort({ createdAt: -1 })
        .limit(10)
        .select('-metadata.token -metadata.password -metadata.otp -metadata.secret')
    ]);

    // DB Ping test with latency measurement
    let dbStatus: 'CONNECTED' | 'DISCONNECTED' = 'DISCONNECTED';
    let dbLatencyMs = 0;
    try {
      const pingStart = Date.now();
      if (mongoose.connection.db) {
        await mongoose.connection.db.admin().ping();
        dbLatencyMs = Date.now() - pingStart;
        dbStatus = 'CONNECTED';
      }
    } catch {
      dbStatus = 'DISCONNECTED';
    }

    // Process Revenue Calculations
    const verifiedCustomerCollectionsPaise = customerPaymentTotalsRaw[0]?.totalCollectedPaise || 0;
    const verifiedCustomerRefundsPaise = customerPaymentTotalsRaw[0]?.totalRefundedPaise || 0;
    const netCustomerRevenuePaise = Math.max(0, verifiedCustomerCollectionsPaise - verifiedCustomerRefundsPaise);
    const platformSubscriptionRevenuePaise = subscriptionRevenueRaw[0]?.totalPaise || 0;
    const totalPlatformGrossPaise = platformSubscriptionRevenuePaise + verifiedCustomerCollectionsPaise;

    // Conversion rate: (paid subscriptions / total subscriptions ever recorded) * 100
    const conversionRatePercent =
      totalSubscriptionsCount > 0
        ? Math.round((paidSubscriptionsCount / totalSubscriptionsCount) * 10000) / 100
        : 0;

    // Upcoming expirations formatting
    const upcomingExpirations = upcomingExpirationsDocs.map((sub: any) => {
      const tenant = sub.tenantId || {};
      const diffMs = sub.currentPeriodEnd.getTime() - now.getTime();
      const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
      return {
        subscriptionId: sub._id,
        tenantId: tenant._id || sub.tenantId,
        businessName: tenant.name || 'Unknown Business',
        planId: sub.planId,
        planType: sub.planType,
        expiresAt: sub.currentPeriodEnd,
        daysRemaining
      };
    });

    return {
      businessOverview: {
        totalBusinesses,
        activeBusinesses,
        trialBusinesses: trialSubscriptions,
        expiredSubscriptions,
        suspendedBusinesses,
        cancelledBusinesses,
        businessesByCategory: businessesByCategoryRaw.map((b) => ({
          category: b._id || 'Unspecified',
          count: b.count
        })),
        businessesByPlan: businessesByPlanRaw.map((p) => ({
          planId: p._id || 'None',
          count: p.count
        })),
        businessesCreatedOverTime: businessGrowthRaw.map((g) => ({
          period: `${g._id.year}-${String(g._id.month).padStart(2, '0')}`,
          count: g.count
        }))
      },
      customerOverview: {
        totalCustomers,
        activeCustomers,
        inactiveCustomers,
        defaulterCustomers,
        customerGrowthOverTime: customerGrowthRaw.map((g) => ({
          period: `${g._id.year}-${String(g._id.month).padStart(2, '0')}`,
          count: g.count
        }))
      },
      subscriptionOverview: {
        activeSubscriptions,
        trialSubscriptions,
        expiredSubscriptions,
        suspendedSubscriptions,
        planDistribution: businessesByPlanRaw.map((p) => ({
          planId: p._id || 'None',
          count: p.count
        })),
        upcomingExpirations,
        conversionRatePercent
      },
      revenueOverview: {
        currency: 'INR',
        unit: 'paise',
        verifiedCustomerCollectionsPaise,
        verifiedCustomerRefundsPaise,
        netCustomerRevenuePaise,
        platformSubscriptionRevenuePaise,
        totalPlatformGrossPaise,
        paymentMethodDistribution: paymentMethodsRaw.map((m) => ({
          method: m._id || 'UNKNOWN',
          count: m.count,
          totalPaise: m.totalPaise
        })),
        monthlyRevenueTrends: monthlyCustomerRevenueRaw.map((r) => ({
          period: `${r._id.year}-${String(r._id.month).padStart(2, '0')}`,
          collectedPaise: r.collectedPaise,
          refundedPaise: r.refundedPaise,
          netPaise: Math.max(0, r.collectedPaise - r.refundedPaise)
        }))
      },
      operationalOverview: {
        database: {
          status: dbStatus,
          latencyMs: dbLatencyMs,
          connected: DatabaseConnection.isReady()
        },
        failedWebhooksCount,
        unresolvedDefaultersCount: defaulterCustomers,
        recentSecurityEvents,
        recentAdminActions
      }
    };
  }

  /**
   * Generates filtered time-series platform analytics for custom date ranges and segments.
   */
  public static async getPlatformAnalytics(query: IPlatformAnalyticsQuery) {
    const filter: any = {};
    const dateMatch: any = {};

    if (query.startDate) {
      dateMatch.$gte = new Date(query.startDate);
    }
    if (query.endDate) {
      dateMatch.$lte = new Date(query.endDate);
    }

    if (query.category) {
      filter.category = query.category;
    }

    // Resolve tenant IDs if filtered by category or plan
    let scopedTenantIds: mongoose.Types.ObjectId[] | null = null;
    if (query.category) {
      const tenants = await TenantModel.find({ category: query.category } as any).select('_id').lean();
      scopedTenantIds = tenants.map((t: any) => t._id);
    }

    // Match conditions for payments and customers
    const paymentMatch: any = {
      status: {
        $in: [
          PaymentStatus.SUCCESS,
          PaymentStatus.PARTIALLY_REFUNDED,
          PaymentStatus.REFUNDED
        ]
      }
    };
    const customerMatch: any = {};
    const tenantMatch: any = {};

    if (Object.keys(dateMatch).length > 0) {
      paymentMatch.paymentDate = dateMatch;
      customerMatch.createdAt = dateMatch;
      tenantMatch.createdAt = dateMatch;
    }

    if (scopedTenantIds) {
      paymentMatch.tenantId = { $in: scopedTenantIds };
      customerMatch.tenantId = { $in: scopedTenantIds };
      tenantMatch._id = { $in: scopedTenantIds };
    }

    const [
      newBusinessesCount,
      newCustomersCount,
      paymentAggregate,
      categoryDistributionRaw,
      statusDistributionRaw,
      timeSeriesRevenueRaw
    ] = await Promise.all([
      TenantModel.countDocuments(tenantMatch),
      CustomerModel.countDocuments(customerMatch),
      PaymentModel.aggregate([
        { $match: paymentMatch },
        {
          $group: {
            _id: null,
            totalCollectedPaise: { $sum: '$totalAmount' },
            totalRefundedPaise: { $sum: '$refundedAmount' },
            count: { $sum: 1 }
          }
        }
      ]),
      TenantModel.aggregate([
        { $match: tenantMatch },
        { $group: { _id: '$category', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      TenantModel.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      PaymentModel.aggregate([
        { $match: paymentMatch },
        {
          $group: {
            _id: {
              year: { $year: '$paymentDate' },
              month: { $month: '$paymentDate' },
              day: { $dayOfMonth: '$paymentDate' }
            },
            collectedPaise: { $sum: '$totalAmount' },
            refundedPaise: { $sum: '$refundedAmount' },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.year': 1, '_id.month': 1, '_id.day': 1 } }
      ])
    ]);

    const collectedPaise = paymentAggregate[0]?.totalCollectedPaise || 0;
    const refundedPaise = paymentAggregate[0]?.totalRefundedPaise || 0;
    const netPaise = Math.max(0, collectedPaise - refundedPaise);

    return {
      period: {
        startDate: query.startDate || null,
        endDate: query.endDate || null
      },
      summary: {
        newBusinessesCount,
        newCustomersCount,
        verifiedPaymentCount: paymentAggregate[0]?.count || 0,
        totalCollectedPaise: collectedPaise,
        totalRefundedPaise: refundedPaise,
        netRevenuePaise: netPaise
      },
      categoryDistribution: categoryDistributionRaw.map((c) => ({
        category: c._id || 'Unspecified',
        count: c.count
      })),
      statusDistribution: statusDistributionRaw.map((s) => ({
        status: s._id,
        count: s.count
      })),
      dailyRevenueTimeSeries: timeSeriesRevenueRaw.map((t) => ({
        date: `${t._id.year}-${String(t._id.month).padStart(2, '0')}-${String(t._id.day).padStart(2, '0')}`,
        collectedPaise: t.collectedPaise,
        refundedPaise: t.refundedPaise,
        netPaise: Math.max(0, t.collectedPaise - t.refundedPaise),
        count: t.count
      }))
    };
  }
}
