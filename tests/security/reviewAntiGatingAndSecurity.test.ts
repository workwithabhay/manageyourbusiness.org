import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { ReviewQrService } from '../../src/modules/reviews/reviewQr.service';
import { ReviewFeedbackModel } from '../../src/modules/reviews/reviewFeedback.model';
import { ReviewInternalNoteModel } from '../../src/modules/reviews/reviewInternalNote.model';
import { FeedbackStatus } from '../../src/shared/enums/review.enum';

const app = createApp();
const request = supertest(app);

describe('Security & Policy Compliance: Anti-Gating, Tenant Isolation & Access Controls', () => {
  let tenantAContext: any;
  let tenantBContext: any;
  let tenantAHeaders: Record<string, string>;
  let tenantBHeaders: Record<string, string>;
  let qrA: any;
  let qrARawToken: string;
  let feedbackAId: string;

  beforeAll(async () => {
    // 1. Setup Tenant A Context
    tenantAContext = await TestFactory.createTenantContext({ tenantName: 'Alpha Academy' });
    tenantAHeaders = {
      Authorization: `Bearer ${tenantAContext.accessToken}`,
      'x-tenant-id': tenantAContext.tenant._id.toString()
    };

    // 2. Setup Tenant B Context
    tenantBContext = await TestFactory.createTenantContext({ tenantName: 'Beta Institute' });
    tenantBHeaders = {
      Authorization: `Bearer ${tenantBContext.accessToken}`,
      'x-tenant-id': tenantBContext.tenant._id.toString()
    };

    // 3. Create Review QR for Tenant A with configured Google Review URL
    const qrResult = await ReviewQrService.createReviewQr(
      tenantAContext.tenant._id,
      tenantAContext.user._id,
      {
        name: 'Alpha Front Desk',
        googleReviewUrl: 'https://g.page/r/alphaacademy/review',
        publicReviewEnabled: true
      }
    );
    qrA = qrResult.qr;
    qrARawToken = qrResult.rawToken;
  });

  // =========================================================================
  // CRITICAL ANTI-GATING VERIFICATION SUITE
  // =========================================================================
  describe('1. Anti-Gating Compliance (Google Review Policy & Fairness)', () => {
    it('MUST return the exact same Google Review URL and invitation for 1-star ratings (NO negative gating)', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 1,
          feedbackText: 'Terrible experience! Rude staff and broken equipment.'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rating).toBe(1);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/alphaacademy/review');
      expect(res.body.data.googleReviewInvitation).toBeDefined();
      expect(res.body.data.googleReviewInvitation).toContain('share your review publicly on Google');

      feedbackAId = res.body.data.feedbackId;
    });

    it('MUST return the exact same Google Review URL and invitation for 2-star ratings', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 2,
          feedbackText: 'Disappointed with the lack of parking and slow service.'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rating).toBe(2);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/alphaacademy/review');
      expect(res.body.data.googleReviewInvitation).toBeDefined();
    });

    it('MUST return the exact same Google Review URL and invitation for 3-star ratings', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 3,
          feedbackText: 'Average experience. Could be improved.'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rating).toBe(3);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/alphaacademy/review');
      expect(res.body.data.googleReviewInvitation).toBeDefined();
    });

    it('MUST return the exact same Google Review URL and invitation for 4-star ratings', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 4,
          feedbackText: 'Great overall atmosphere.'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rating).toBe(4);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/alphaacademy/review');
      expect(res.body.data.googleReviewInvitation).toBeDefined();
    });

    it('MUST return the exact same Google Review URL and invitation for 5-star ratings', async () => {
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'Best in class facility and friendly staff!'
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.rating).toBe(5);
      expect(res.body.data.googleReviewUrl).toBe('https://g.page/r/alphaacademy/review');
      expect(res.body.data.googleReviewInvitation).toBeDefined();
    });

    it('MUST NOT return Google Review URL when public review is disabled, regardless of rating', async () => {
      // Create a QR with publicReviewEnabled: false
      const disabledQr = await ReviewQrService.createReviewQr(
        tenantAContext.tenant._id,
        tenantAContext.user._id,
        {
          name: 'Private Internal QR',
          googleReviewUrl: 'https://g.page/r/alphaacademy/review',
          publicReviewEnabled: false
        }
      );

      // Submit 5-star review to this private QR
      const res = await request
        .post(`/api/v1/public/reviews/${disabledQr.rawToken}/submit`)
        .send({ rating: 5, feedbackText: 'Private five stars' });

      expect(res.status).toBe(201);
      expect(res.body.data.googleReviewUrl).toBeNull();
      expect(res.body.data.googleReviewInvitation).toBeNull();
    });
  });

  // =========================================================================
  // TENANT ISOLATION TESTS
  // =========================================================================
  describe('2. Multi-Tenant Isolation', () => {
    it('Tenant B staff CANNOT access Tenant A review feedback by ID', async () => {
      const res = await request
        .get(`/api/v1/reviews/${feedbackAId}`)
        .set(tenantBHeaders);

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('REVIEW_NOT_FOUND');
    });

    it('Tenant B staff CANNOT add internal notes to Tenant A review feedback', async () => {
      const res = await request
        .post(`/api/v1/reviews/${feedbackAId}/notes`)
        .set(tenantBHeaders)
        .send({ note: 'Intruder note from Tenant B' });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('REVIEW_NOT_FOUND');

      // Verify no note was written
      const notes = await ReviewInternalNoteModel.find({ feedbackId: feedbackAId });
      expect(notes.length).toBe(0);
    });

    it('Tenant B staff CANNOT update feedback status of Tenant A feedback', async () => {
      const res = await request
        .patch(`/api/v1/reviews/${feedbackAId}/status`)
        .set(tenantBHeaders)
        .send({ status: FeedbackStatus.RESOLVED });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('REVIEW_NOT_FOUND');

      // Verify status in DB remains NEW
      const feedback = await ReviewFeedbackModel.findById(feedbackAId);
      expect(feedback!.feedbackStatus).toBe(FeedbackStatus.NEW);
    });

    it('Tenant B staff review list ONLY contains Tenant B feedback', async () => {
      const res = await request.get('/api/v1/reviews').set(tenantBHeaders);

      expect(res.status).toBe(200);
      expect(res.body.data.length).toBe(0); // Tenant B has not received feedback yet
    });
  });

  // =========================================================================
  // DATA LEAK & SECURITY PREVENTION
  // =========================================================================
  describe('3. Sensitive Data Leak Prevention', () => {
    it('Public landing response MUST NEVER leak tokenHash, tenantId, or staff IDs', async () => {
      const res = await request.get(`/api/v1/public/reviews/${qrARawToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.tokenHash).toBeUndefined();
      expect(res.body.data.tenantId).toBeUndefined();
      expect(res.body.data.createdBy).toBeUndefined();
      expect(res.body.data.updatedBy).toBeUndefined();
    });

    it('Public review submit response MUST NEVER return internal staff notes', async () => {
      // Add a staff internal note
      await request
        .post(`/api/v1/reviews/${feedbackAId}/notes`)
        .set(tenantAHeaders)
        .send({ note: 'Confidential staff assessment of customer' });

      // Ensure that submit response does not leak internal notes
      const res = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({ rating: 4, feedbackText: 'Another review' });

      expect(res.status).toBe(201);
      expect(res.body.data.internalNotes).toBeUndefined();
      expect(res.body.data.notes).toBeUndefined();
    });

    it('Rejects malicious/insecure URLs in Google review configuration', async () => {
      const res = await request
        .post('/api/v1/reviews/qr')
        .set(tenantAHeaders)
        .send({
          name: 'Hacked QR',
          googleReviewUrl: 'javascript:alert(document.cookie)'
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('Rejects reusing an idempotency key with a conflicting/different payload', async () => {
      const key = `conflict-idemp-${Date.now()}`;

      // First submission with 5 stars
      const firstRes = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 5,
          feedbackText: 'Great service',
          idempotencyKey: key
        });

      expect(firstRes.status).toBe(201);

      // Second submission reusing same key with 1 star (payload mismatch)
      const conflictRes = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({
          rating: 1,
          feedbackText: 'Changed my mind completely, terrible',
          idempotencyKey: key
        });

      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    });

    it('Correctly scopes idempotency keys per tenant without cross-tenant collisions', async () => {
      // Create QR for Tenant B
      const qrBResult = await ReviewQrService.createReviewQr(
        tenantBContext.tenant._id,
        tenantBContext.user._id,
        { name: 'Beta QR' }
      );

      const sharedKey = `shared-tenant-key-${Date.now()}`;

      // Submit in Tenant A
      const resA = await request
        .post(`/api/v1/public/reviews/${qrARawToken}/submit`)
        .send({ rating: 5, idempotencyKey: sharedKey });

      expect(resA.status).toBe(201);

      // Submit in Tenant B with identical idempotencyKey
      const resB = await request
        .post(`/api/v1/public/reviews/${qrBResult.rawToken}/submit`)
        .send({ rating: 4, idempotencyKey: sharedKey });

      expect(resB.status).toBe(201);
      expect(resA.body.data.feedbackId).not.toBe(resB.body.data.feedbackId);
    });
  });
});
