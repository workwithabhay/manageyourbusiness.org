import { Router } from 'express';
import { PublicReviewController } from './publicReview.controller';
import { publicReviewRateLimiter } from '../../middleware/rateLimiter';

export const publicReviewRoutes = Router();

// Public review landing page (fetch branding, greetings, theme)
publicReviewRoutes.get('/:token', PublicReviewController.getLanding);

// Public review submission with dedicated rate limiting
publicReviewRoutes.post(
  '/:token/submit',
  publicReviewRateLimiter,
  PublicReviewController.submitReview
);

