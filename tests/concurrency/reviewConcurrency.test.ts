import { describe, it, expect, beforeAll } from 'vitest';
import supertest from 'supertest';
import { createApp } from '../../src/app';
import { TestFactory } from '../helpers/testFactory';
import { ReviewQrService } from '../../src/modules/reviews/reviewQr.service';
import { ReviewFeedbackModel } from '../../src/modules/reviews/reviewFeedback.model';
import { ReviewQrModel } from '../../src/modules/reviews/reviewQr.model';

const app = createApp();
const request = supertest(app);

describe('Concurrency & Idempotency: Review Submissions & QR Token Rotation', () => {
  let context: any;
  let headers: Record<string, string>;
  let qrDoc: any;
  let rawToken: string;

  beforeAll(async () => {
    await ReviewFeedbackModel.init();
    await ReviewQrModel.init();
    // 1. Setup Tenant Context
    context = await TestFactory.createTenantContext({ tenantName: 'Concurrency Test Hub' });
    headers = {
      Authorization: `Bearer ${context.accessToken}`,
      'x-tenant-id': context.tenant._id.toString()
    };

    // 2. Create Review QR
    const result = await ReviewQrService.createReviewQr(
      context.tenant._id,
      context.user._id,
      {
        name: 'Concurrent Front Desk',
        googleReviewUrl: 'https://g.page/r/concurrencyhub/review',
        publicReviewEnabled: true
      }
    );
    qrDoc = result.qr;
    rawToken = result.rawToken;
  });

  describe('1. Concurrent Review Submissions with Idempotency Key', () => {
    it('should create exactly ONE feedback record when 10 requests fire concurrently with identical idempotencyKey', async () => {
      const idempotencyKey = `concurrent-idemp-${Date.now()}`;
      const payload = {
        rating: 5,
        feedbackText: 'High concurrent submission test',
        idempotencyKey
      };

      // Fire 10 parallel submissions
      const promises = Array.from({ length: 10 }).map(() =>
        request
          .post(`/api/v1/public/reviews/${rawToken}/submit`)
          .send(payload)
      );

      const responses = await Promise.all(promises);

      // Verify every response succeeded (status 200 or 201)
      for (const res of responses) {
        expect([200, 201]).toContain(res.status);
        expect(res.body.success).toBe(true);
        expect(res.body.data.rating).toBe(5);
      }

      // Collect all feedbackIds returned
      const feedbackIds = responses.map((r) => r.body.data.feedbackId);
      const uniqueFeedbackIds = new Set(feedbackIds);

      // Exactly ONE unique feedbackId returned across all 10 responses
      expect(uniqueFeedbackIds.size).toBe(1);

      // Verify in DB that only 1 record exists
      const dbCount = await ReviewFeedbackModel.countDocuments({
        tenantId: context.tenant._id,
        idempotencyKey
      });
      expect(dbCount).toBe(1);
    });
  });

  describe('2. Concurrent QR Token Rotations', () => {
    it('should handle concurrent rotation requests safely without corrupting QR state', async () => {
      const rotationPromises = Array.from({ length: 3 }).map(() =>
        request
          .post(`/api/v1/reviews/qr/${qrDoc._id}/rotate`)
          .set(headers)
          .send({})
      );

      const responses = await Promise.all(rotationPromises);

      for (const res of responses) {
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.rawToken).toBeDefined();
      }

      // Check DB state has single active valid tokenHash
      const updatedQr = await ReviewQrModel.findById(qrDoc._id);
      expect(updatedQr).not.toBeNull();
      expect(updatedQr!.tokenHash).toBeDefined();
      expect(updatedQr!.tokenHash.length).toBe(64);
    });
  });
});
