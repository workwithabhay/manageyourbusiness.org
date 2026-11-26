import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { ReviewQrModel } from '../../src/modules/reviews/reviewQr.model';
import { ReviewFeedbackModel } from '../../src/modules/reviews/reviewFeedback.model';
import { ReviewInternalNoteModel } from '../../src/modules/reviews/reviewInternalNote.model';
import { CustomerModel } from '../../src/modules/customers/customer.model';
import { FeedbackStatus, ReviewQrStatus } from '../../src/shared/enums/review.enum';
import { CustomerStatus, RegistrationSource } from '../../src/shared/enums/customerStatus.enum';

const app = createApp();
const request = supertest(app);

describe('Integration: Review Lifecycle, QR Management & Staff Operations', () => {
  let context: any;
  let headers: Record<string, string>;
  let createdQrId: string;
  let activeRawToken: string;
  let customerDoc: any;
  let feedbackId: string;

  beforeAll(async () => {
    // 1. Setup Tenant Context
    context = await TestFactory.createTenantContext({ tenantName: 'Zenith Wellness Hub' });
    headers = {
      Authorization: `Bearer ${context.accessToken}`,
      'x-tenant-id': context.tenant._id.toString()
    };

    // 2. Create a customer to test linking
    customerDoc = await CustomerModel.create({
      tenantId: context.tenant._id,
      branchId: context.branch._id,
      customerCode: 'CUST-REV-001',
      firstName: 'Priya',
      lastName: 'Sharma',
      fullName: 'Priya Sharma',
      phone: '+919876500001',
      normalizedPhone: '9876500001',
      countryCallingCode: '+91',
      status: CustomerStatus.ACTIVE,
      registrationSource: RegistrationSource.MANUAL,
      registeredAt: new Date()
    });

    await CustomerModel.create({
      tenantId: context.tenant._id,
      branchId: context.branch._id,
      customerCode: 'CUST-REV-002',
      firstName: 'Aman',
      lastName: 'Verma',
      fullName: 'Aman Verma',
      email: 'aman.verma@example.com',
      normalizedEmail: 'aman.verma@example.com',
      phone: '+919876500002',
      normalizedPhone: '9876500002',
      countryCallingCode: '+91',
      status: CustomerStatus.ACTIVE,
      registrationSource: RegistrationSource.MANUAL,
      registeredAt: new Date()
    });
  });

  describe('1. Review QR Management (Staff Operations)', () => {
    it('should create a new review QR code with branding & Google Review URL', async () => {
      const res = await request
        .post('/api/v1/reviews/qr')
        .set(headers)
        .send({
          name: 'Reception Counter QR',
          branchId: context.branch._id.toString(),
          greeting: 'We hope you had a rejuvenating visit!',
          description: 'Your feedback helps our therapists deliver the best experience.',
          googleReviewUrl: 'https://g.page/r/zenithwellness/review',
          theme: {
            primaryColor: '#10B981',
            backgroundColor: '#F0FDF4'
          }
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.qr).toBeDefined();
      expect(res.body.data.rawToken).toBeDefined();
      expect(res.body.data.rawToken.length).toBe(64); // 32-byte hex

      // Security verify: tokenHash is NOT exposed in the JSON response
      expect(res.body.data.qr.tokenHash).toBeUndefined();
      expect(res.body.data.qr.name).toBe('Reception Counter QR');
      expect(res.body.data.qr.status).toBe(ReviewQrStatus.ACTIVE);

      createdQrId = res.body.data.qr._id;
      activeRawToken = res.body.data.rawToken;
    });

    it('should reject branchId belonging to another tenant when creating Review QR', async () => {
      const foreignContext = await TestFactory.createTenantContext({ tenantName: 'Foreign Business' });
      const res = await request
        .post('/api/v1/reviews/qr')
        .set(headers)
        .send({
          name: 'Invalid Cross Branch QR',
          branchId: foreignContext.branch._id.toString()
        });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    it('should list review QRs for the tenant', async () => {
      const res = await request.get('/api/v1/reviews/qr').set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      expect(res.body.data[0]._id).toBe(createdQrId);
      // Ensure tokenHash is stripped
      expect(res.body.data[0].tokenHash).toBeUndefined();
    });

    it('should retrieve a single review QR by ID', async () => {
      const res = await request.get(`/api/v1/reviews/qr/${createdQrId}`).set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data._id).toBe(createdQrId);
      expect(res.body.data.name).toBe('Reception Counter QR');
      expect(res.body.data.tokenHash).toBeUndefined();
    });

    it('should update review QR settings', async () => {
      const res = await request
        .patch(`/api/v1/reviews/qr/${createdQrId}`)
        .set(headers)
        .send({
          name: 'Main Lobby & Reception QR',
          greeting: 'How was your session today?'
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.name).toBe('Main Lobby & Reception QR');
      expect(res.body.data.greeting).toBe('How was your session today?');
    });

    it('should rotate review QR token, invalidating old token and issuing new one', async () => {
      const oldRawToken = activeRawToken;

      const res = await request
        .post(`/api/v1/reviews/qr/${createdQrId}/rotate`)
        .set(headers)
        .send({});

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rawToken).toBeDefined();
      expect(res.body.data.rawToken).not.toBe(oldRawToken);

      const newRawToken = res.body.data.rawToken;

      // Old token must fail
      const oldLandingRes = await request.get(`/api/v1/public/reviews/${oldRawToken}`);
      expect(oldLandingRes.status).toBe(404);

      // New token must succeed
      const newLandingRes = await request.get(`/api/v1/public/reviews/${newRawToken}`);
      expect(newLandingRes.status).toBe(200);

      // Update active token
      activeRawToken = newRawToken;
    });
  });

  describe('2. Public Review Landing Page', () => {
    it('should serve public branding, theme, greeting, and Google review availability', async () => {
      const res = await request.get(`/api/v1/public/reviews/${activeRawToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.businessName).toBe('Zenith Wellness Hub');
      expect(res.body.data.branchName).toBe(context.branch.name);
      expect(res.body.data.greeting).toBe('How was your session today?');
      expect(res.body.data.theme.primaryColor).toBe('#10B981');
      expect(res.body.data.googleReviewEnabled).toBe(true);

      // Verify no sensitive internal tenant fields are leaked
      expect(res.body.data.tokenHash).toBeUndefined();
      expect(res.body.data._id).toBeUndefined();
      expect(res.body.data.tenantId).toBeUndefined();
    });

    it('should return 404 for non-existent token', async () => {
      const res = await request.get('/api/v1/public/reviews/abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('REVIEW_QR_NOT_FOUND');
    });
  });

  describe('3. Customer Review Submission', () => {
    it('should submit an anonymous 5-star review and return Google Review invitation', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'Exceptional massage and relaxing environment!',
          tags: ['therapist', 'cleanliness']
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.feedbackId).toBeDefined();
      expect(res.body.data.rating).toBe(5);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/zenithwellness/review');
      expect(res.body.data.googleReviewInvitation).toContain('share your review publicly on Google');

      feedbackId = res.body.data.feedbackId;

      // Verify in DB
      const record = await ReviewFeedbackModel.findById(feedbackId);
      expect(record).not.toBeNull();
      expect(record!.customerName).toBe('Anonymous');
      expect(record!.rating).toBe(5);
      expect(record!.feedbackStatus).toBe(FeedbackStatus.NEW);
    });

    it('should link customer record automatically when matching phone number is provided', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 4,
          feedbackText: 'Loved the session, thank you Priya!',
          customerPhone: '9876500001'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const record = await ReviewFeedbackModel.findById(res.body.data.feedbackId);
      expect(record).not.toBeNull();
      expect(record!.customerId?.toString()).toBe(customerDoc._id.toString());
      expect(record!.customerName).toBe('Priya Sharma');
    });

    it('should not link customer when ambiguous (phone belongs to Customer A, but email belongs to Customer B)', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 4,
          feedbackText: 'Feedback with conflicting identifiers',
          customerPhone: '9876500001', // Priya's phone
          customerEmail: 'aman.verma@example.com' // Aman's email
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const record = await ReviewFeedbackModel.findById(res.body.data.feedbackId);
      expect(record).not.toBeNull();
      // Ambiguous: must NOT be linked to either customer
      expect(record!.customerId).toBeUndefined();
    });

    it('should ignore arbitrary customerId in request body and not link to it', async () => {
      const arbitraryId = '507f191e810c19729de860ea';
      const res = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'Injection attempt',
          customerId: arbitraryId
        } as any);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);

      const record = await ReviewFeedbackModel.findById(res.body.data.feedbackId);
      expect(record).not.toBeNull();
      expect(record!.customerId).toBeUndefined();
    });

    it('should handle idempotency key gracefully on duplicate submission', async () => {
      const idempotencyKey = 'review-idemp-key-999';

      const firstRes = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'First try submission',
          idempotencyKey
        });

      expect(firstRes.status).toBe(201);
      const firstId = firstRes.body.data.feedbackId;

      const secondRes = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'First try submission',
          idempotencyKey
        });

      expect(secondRes.status).toBe(200);
      expect(secondRes.body.data.replayed).toBe(true);
      expect(secondRes.body.data.feedbackId).toBe(firstId);

      // Verify only 1 record created
      const count = await ReviewFeedbackModel.countDocuments({
        tenantId: context.tenant._id,
        idempotencyKey
      });
      expect(count).toBe(1);
    });
  });

  describe('4. Staff Feedback Management & Service Recovery', () => {
    it('should list customer feedback with pagination and filters', async () => {
      const res = await request.get('/api/v1/reviews').set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(3);
      expect(res.body.meta.pagination.total).toBeGreaterThanOrEqual(3);
    });

    it('should filter feedback by rating', async () => {
      const res = await request.get('/api/v1/reviews?rating=4').set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      for (const item of res.body.data) {
        expect(item.rating).toBe(4);
      }
    });

    it('should retrieve a single feedback record by ID with internal notes', async () => {
      const res = await request.get(`/api/v1/reviews/${feedbackId}`).set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.feedback._id).toBe(feedbackId);
      expect(Array.isArray(res.body.data.internalNotes)).toBe(true);
    });

    it('should allow staff to add private internal notes', async () => {
      const noteRes = await request
        .post(`/api/v1/reviews/${feedbackId}/notes`)
        .set(headers)
        .send({
          note: 'Customer had a VIP booking. Therapist was requested for follow-up.'
        });

      expect(noteRes.status).toBe(201);
      expect(noteRes.body.success).toBe(true);
      expect(noteRes.body.data.note).toBe('Customer had a VIP booking. Therapist was requested for follow-up.');

      // Retrieve notes
      const listNotesRes = await request.get(`/api/v1/reviews/${feedbackId}/notes`).set(headers);
      expect(listNotesRes.status).toBe(200);
      expect(listNotesRes.body.data.length).toBe(1);
      expect(listNotesRes.body.data[0].note).toBe('Customer had a VIP booking. Therapist was requested for follow-up.');
    });

    it('should update feedback status to UNDER_REVIEW and then RESOLVED', async () => {
      // 1. Move to UNDER_REVIEW
      const step1 = await request
        .patch(`/api/v1/reviews/${feedbackId}/status`)
        .set(headers)
        .send({
          status: FeedbackStatus.UNDER_REVIEW
        });

      expect(step1.status).toBe(200);
      expect(step1.body.data.feedbackStatus).toBe(FeedbackStatus.UNDER_REVIEW);

      // 2. Move to RESOLVED with notes
      const step2 = await request
        .patch(`/api/v1/reviews/${feedbackId}/status`)
        .set(headers)
        .send({
          status: FeedbackStatus.RESOLVED,
          resolutionNotes: 'Customer contacted, shared thank-you gift voucher.'
        });

      expect(step2.status).toBe(200);
      expect(step2.body.data.feedbackStatus).toBe(FeedbackStatus.RESOLVED);
      expect(step2.body.data.resolutionNotes).toBe('Customer contacted, shared thank-you gift voucher.');
      expect(step2.body.data.resolvedAt).toBeDefined();
    });
  });

  describe('5. Review Analytics & Metrics', () => {
    it('should compute comprehensive analytics via aggregation pipeline', async () => {
      const res = await request.get('/api/v1/reviews/analytics').set(headers);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      const analytics = res.body.data;

      expect(analytics.totalCount).toBeGreaterThanOrEqual(3);
      expect(analytics.averageRating).toBeGreaterThanOrEqual(1);
      expect(analytics.averageRating).toBeLessThanOrEqual(5);

      // Rating distribution checks
      expect(analytics.ratingDistribution[1]).toBeDefined();
      expect(analytics.ratingDistribution[5]).toBeGreaterThanOrEqual(1);

      // Status breakdown checks
      expect(analytics.statusBreakdown[FeedbackStatus.RESOLVED]).toBeGreaterThanOrEqual(1);

      // Service recovery resolution rate
      expect(typeof analytics.resolutionRatePercent).toBe('number');
      expect(analytics.resolutionRatePercent).toBeGreaterThan(0);
    });

    it('should handle analytics gracefully on empty dataset without NaN or errors', async () => {
      const emptyContext = await TestFactory.createTenantContext({ tenantName: 'Brand New Space' });
      const emptyHeaders = {
        Authorization: `Bearer ${emptyContext.accessToken}`,
        'x-tenant-id': emptyContext.tenant._id.toString()
      };

      const res = await request.get('/api/v1/reviews/analytics').set(emptyHeaders);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.totalCount).toBe(0);
      expect(res.body.data.averageRating).toBe(0);
      expect(res.body.data.resolutionRatePercent).toBe(0);
      expect(res.body.data.ratingDistribution[1]).toBe(0);
      expect(res.body.data.ratingDistribution[5]).toBe(0);
      expect(res.body.data.branchBreakdown).toEqual([]);
      expect(res.body.data.dailyTrends).toEqual([]);
    });
  });

  describe('6. Review QR Deactivation', () => {
    it('should deactivate review QR and reject future public submissions', async () => {
      const deactivateRes = await request
        .post(`/api/v1/reviews/qr/${createdQrId}/deactivate`)
        .set(headers)
        .send({ reason: 'Seasonal campaign completed' });

      expect(deactivateRes.status).toBe(200);
      expect(deactivateRes.body.data.status).toBe(ReviewQrStatus.INACTIVE);

      // Landing page now rejected
      const landingRes = await request.get(`/api/v1/public/reviews/${activeRawToken}`);
      expect(landingRes.status).toBe(400);
      expect(landingRes.body.error.code).toBe('REVIEW_QR_INACTIVE');

      // Review submission now rejected
      const submitRes = await request
        .post(`/api/v1/public/reviews/${activeRawToken}/submit`)
        .send({ rating: 5 });

      expect(submitRes.status).toBe(400);
      expect(submitRes.body.error.code).toBe('REVIEW_QR_INACTIVE');
    });
  });
});
