import { Router } from 'express';
import { ManualUpiController } from './manualUpi.controller';
import {
  publicPaymentRateLimiter,
  publicPaymentProofUploadRateLimiter
} from '../../middleware/rateLimiter';
import { parseMultipartImageMiddleware } from '../../shared/upload/multipartImageParser';

export const publicPaymentRoutes = Router();

// Authorized short-lived signed media endpoint (HMAC verified & cross-origin readable)
publicPaymentRoutes.get(
  '/media/:signedToken',
  publicPaymentRateLimiter,
  ManualUpiController.serveSignedPrivateMedia
);

// Public payment page data by SHA-256 hashed secure token
publicPaymentRoutes.get(
  '/:token',
  publicPaymentRateLimiter,
  ManualUpiController.getPublicPaymentPage
);

// Initial payment proof upload (multipart/form-data with image screenshot)
publicPaymentRoutes.post(
  '/:token/proof',
  publicPaymentProofUploadRateLimiter,
  parseMultipartImageMiddleware({
    fieldNames: ['screenshot', 'file', 'image'],
    required: true
  }),
  ManualUpiController.submitPublicPaymentProof
);

// Resubmit corrected proof after rejection
publicPaymentRoutes.post(
  '/:token/proof/:proofId/resubmit',
  publicPaymentProofUploadRateLimiter,
  parseMultipartImageMiddleware({
    fieldNames: ['screenshot', 'file', 'image'],
    required: true
  }),
  ManualUpiController.resubmitPublicPaymentProof
);

