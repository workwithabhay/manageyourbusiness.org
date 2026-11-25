import { Router } from 'express';
import { PublicRegistrationController } from './publicRegistration.controller';
import { publicRegistrationRateLimiter } from '../../middleware/rateLimiter';

export const publicRegistrationRoutes = Router();

// Public registration endpoints do NOT require auth or tenant headers.
// Tenant and form version are resolved via publicToken.
publicRegistrationRoutes.get(
  '/:token',
  publicRegistrationRateLimiter,
  PublicRegistrationController.getFormSchema
);

publicRegistrationRoutes.post(
  '/:token/submit',
  publicRegistrationRateLimiter,
  PublicRegistrationController.submitRegistration
);

