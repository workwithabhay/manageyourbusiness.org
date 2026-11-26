import { describe, it, expect } from 'vitest';
import {
  createReviewQrSchema,
  updateReviewQrSchema,
  publicReviewSubmitSchema,
  updateFeedbackStatusSchema,
  createInternalNoteSchema,
  listFeedbackQuerySchema
} from '../../src/modules/reviews/review.validation';
import { FeedbackStatus } from '../../src/shared/enums/review.enum';
import crypto from 'crypto';

describe('Unit: Review & Feedback Validation Schemas', () => {
  describe('publicReviewSubmitSchema', () => {
    it('should validate valid ratings between 1 and 5', () => {
      for (let rating = 1; rating <= 5; rating++) {
        const result = publicReviewSubmitSchema.safeParse({ rating });
        expect(result.success).toBe(true);
      }
    });

    it('should reject rating below 1 or above 5', () => {
      const under = publicReviewSubmitSchema.safeParse({ rating: 0 });
      expect(under.success).toBe(false);

      const over = publicReviewSubmitSchema.safeParse({ rating: 6 });
      expect(over.success).toBe(false);
    });

    it('should reject non-integer ratings like 3.5 or 4.2', () => {
      const decimal = publicReviewSubmitSchema.safeParse({ rating: 3.5 });
      expect(decimal.success).toBe(false);
    });

    it('should accept valid optional fields', () => {
      const result = publicReviewSubmitSchema.safeParse({
        rating: 5,
        feedbackText: 'Outstanding service and clean facilities!',
        tags: ['service', 'cleanliness'],
        customerName: 'Rahul Sharma',
        customerEmail: 'rahul@example.com',
        customerPhone: '+919876543210',
        idempotencyKey: 'idemp-12345'
      });
      expect(result.success).toBe(true);
    });

    it('should reject invalid email formats', () => {
      const result = publicReviewSubmitSchema.safeParse({
        rating: 4,
        customerEmail: 'not-an-email'
      });
      expect(result.success).toBe(false);
    });

    it('should reject feedbackText exceeding 2000 characters', () => {
      const longText = 'a'.repeat(2001);
      const result = publicReviewSubmitSchema.safeParse({
        rating: 3,
        feedbackText: longText
      });
      expect(result.success).toBe(false);
    });
  });

  describe('createReviewQrSchema & Google Review URL validation', () => {
    it('should accept valid HTTPS Google Review URLs', () => {
      const validUrls = [
        'https://g.page/r/example/review',
        'https://search.google.com/local/writereview?placeid=ChIJ1234567890',
        'https://google.com/maps/place/business'
      ];

      for (const googleReviewUrl of validUrls) {
        const result = createReviewQrSchema.safeParse({
          name: 'Reception QR',
          googleReviewUrl
        });
        expect(result.success).toBe(true);
      }
    });

    it('should reject non-HTTPS Google Review URLs (http:// or javascript:)', () => {
      const invalidUrls = [
        'http://g.page/r/example/review',
        'javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'ftp://google.com/review',
        'not-a-url'
      ];

      for (const googleReviewUrl of invalidUrls) {
        const result = createReviewQrSchema.safeParse({
          name: 'Reception QR',
          googleReviewUrl
        });
        expect(result.success).toBe(false);
      }
    });

    it('should validate hex color themes', () => {
      const validTheme = createReviewQrSchema.safeParse({
        name: 'Custom Theme QR',
        theme: {
          primaryColor: '#4F46E5',
          backgroundColor: '#FFFFFF',
          logoUrl: 'https://cdn.example.com/logo.png'
        }
      });
      expect(validTheme.success).toBe(true);

      const invalidColor = createReviewQrSchema.safeParse({
        name: 'Invalid Theme QR',
        theme: {
          primaryColor: 'blue-invalid'
        }
      });
      expect(invalidColor.success).toBe(false);
    });
  });

  describe('updateFeedbackStatusSchema', () => {
    it('should accept all valid FeedbackStatus enum values', () => {
      const statuses = [
        FeedbackStatus.NEW,
        FeedbackStatus.UNDER_REVIEW,
        FeedbackStatus.CONTACTED,
        FeedbackStatus.RESOLVED,
        FeedbackStatus.CLOSED
      ];

      for (const status of statuses) {
        const result = updateFeedbackStatusSchema.safeParse({
          status,
          resolutionNotes: 'Spoke with customer and resolved amicably.'
        });
        expect(result.success).toBe(true);
      }
    });

    it('should reject invalid statuses', () => {
      const result = updateFeedbackStatusSchema.safeParse({
        status: 'UNKNOWN_STATUS'
      });
      expect(result.success).toBe(false);
    });
  });

  describe('createInternalNoteSchema', () => {
    it('should require non-empty note string', () => {
      const empty = createInternalNoteSchema.safeParse({ note: '   ' });
      expect(empty.success).toBe(false);

      const valid = createInternalNoteSchema.safeParse({ note: 'Customer contacted on 26 Nov' });
      expect(valid.success).toBe(true);
    });
  });

  describe('Query Date Range Validation', () => {
    it('should accept valid date ranges where startDate <= endDate', () => {
      const valid = listFeedbackQuerySchema.safeParse({
        startDate: '2026-11-01T00:00:00.000Z',
        endDate: '2026-11-30T23:59:59.999Z'
      });
      expect(valid.success).toBe(true);
    });

    it('should reject inverted date ranges where startDate > endDate', () => {
      const invalid = listFeedbackQuerySchema.safeParse({
        startDate: '2026-11-30T00:00:00.000Z',
        endDate: '2026-11-01T00:00:00.000Z'
      });
      expect(invalid.success).toBe(false);
    });
  });

  describe('Token Security & Hash integrity', () => {
    it('should verify SHA-256 token hashing produces consistent hex digests', () => {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const hash1 = crypto.createHash('sha256').update(rawToken).digest('hex');
      const hash2 = crypto.createHash('sha256').update(rawToken).digest('hex');

      expect(hash1).toBe(hash2);
      expect(hash1.length).toBe(64);
      expect(rawToken.length).toBe(64);
    });
  });
});

