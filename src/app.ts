import express, { Application, Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { helmetConfig } from './config/security';
import { corsConfig } from './config/cors';
import { env } from './config/env';
import { requestIdMiddleware } from './middleware/requestId';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFound';
import { apiRateLimiter } from './middleware/rateLimiter';
import { MetricsService } from './observability/metrics';
import { authRoutes } from './modules/auth/auth.routes';
import { tenantRoutes } from './modules/tenants/tenant.routes';
import { subscriptionRoutes } from './modules/subscriptions/subscription.routes';
import { superAdminRoutes } from './modules/super-admin/superAdmin.routes';
import { healthRoutes } from './modules/health/health.routes';
import { customerRoutes } from './modules/customers/customer.routes';
import { formRoutes } from './modules/forms/form.routes';
import { qrRoutes } from './modules/forms/qr.routes';
import { publicRegistrationRoutes } from './modules/public/publicRegistration.routes';
import { membershipPlanRoutes } from './modules/membership-plans/membershipPlan.routes';
import { customChargeRoutes } from './modules/custom-charges/customCharge.routes';
import { customerMembershipRoutes } from './modules/customer-memberships/customerMembership.routes';
import { invoiceRoutes } from './modules/invoices/invoice.routes';
import { attendanceRoutes } from './modules/attendance/attendance.routes';
import { publicAttendanceRoutes } from './modules/attendance/publicAttendance.routes';
import { branchRoutes } from './modules/branches/branch.routes';
import { reviewRoutes } from './modules/reviews/review.routes';
import { publicReviewRoutes } from './modules/reviews/publicReview.routes';
import { paymentRoutes } from './modules/payments/payment.routes';
import { paymentMethodRoutes } from './modules/payments/paymentMethod.routes';
import { paymentRequestRoutes } from './modules/payments/paymentRequest.routes';
import { paymentProofRoutes } from './modules/payments/paymentProof.routes';
import { publicPaymentRoutes } from './modules/payments/publicPayment.routes';
import { meterRoutes } from './modules/electricity/meter.routes';
import { meterReadingRoutes } from './modules/electricity/meterReading.routes';
import {
  notificationRoutes,
  notificationPreferenceRoutes
} from './modules/notifications/notification.routes';
import { testHelpersRoutes } from './modules/test-helpers/testHelpers.routes';

export const createApp = (): Application => {
  const app = express();

  // Trust first proxy (Nginx, Render, Cloudflare, Vite dev proxy) so req.ip reflects real client IP
  app.set('trust proxy', 1);

  // Security Headers & CORS
  app.use(helmetConfig);
  app.use(cors(corsConfig));

  // Request ID generator
  app.use(requestIdMiddleware);

  // Body Parsing & Cookies
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser(env.COOKIE_SECRET));

  // Request & Metrics Tracking Middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    MetricsService.incrementRequest(req.method);
    res.on('finish', () => {
      MetricsService.decrementActiveRequest(res.statusCode);
    });
    next();
  });

  // Global API Rate Limiter
  app.use(apiRateLimiter);

  // Root Health routes
  app.use('/health', healthRoutes);

  // Version 1 API Routes
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/business', tenantRoutes);
  app.use('/api/v1/subscriptions', subscriptionRoutes);
  app.use('/api/v1/super-admin', superAdminRoutes);
  app.use('/api/v1/health', healthRoutes);
  app.use('/api/v1/customers', customerRoutes);
  app.use('/api/v1/registration-forms', formRoutes);
  app.use('/api/v1/registration-qr', qrRoutes);
  app.use('/api/v1/public/registration', publicRegistrationRoutes);
  app.use('/api/v1/membership-plans', membershipPlanRoutes);
  app.use('/api/v1/custom-charges', customChargeRoutes);
  app.use('/api/v1/memberships', customerMembershipRoutes);
  app.use('/api/v1/invoices', invoiceRoutes);
  app.use('/api/v1/attendance', attendanceRoutes);
  app.use('/api/v1/public/attendance', publicAttendanceRoutes);
  app.use('/api/v1/branches', branchRoutes);
  app.use('/api/v1/reviews', reviewRoutes);
  app.use('/api/v1/public/reviews', publicReviewRoutes);
  app.use('/api/v1/payments', paymentRoutes);
  app.use('/api/v1/payment-methods', paymentMethodRoutes);
  app.use('/api/v1/payment-requests', paymentRequestRoutes);
  app.use('/api/v1/payment-proofs', paymentProofRoutes);
  app.use('/api/v1/public/payment', publicPaymentRoutes);
  app.use('/api/v1/meters', meterRoutes);
  app.use('/api/v1/meter-readings', meterReadingRoutes);
  app.use('/api/v1/notifications', notificationRoutes);
  app.use('/api/v1/notification-preferences', notificationPreferenceRoutes);

  // Strictly test-only E2E helpers (fail-closed in development and production)
  if (
    env.NODE_ENV === 'test' &&
    process.env.ENABLE_E2E_TEST_HELPERS === 'true' &&
    Boolean(process.env.E2E_TEST_SECRET)
  ) {
    app.use('/api/v1/__test__', testHelpersRoutes);
  }

  // 404 Handler
  app.use(notFoundHandler);

  // Centralized Error Handler
  app.use(errorHandler);

  return app;
};

