import { Router } from 'express';
import { AuthController } from './auth.controller';
import { validateRequest } from '../../middleware/validateRequest';
import { authenticate } from '../../middleware/authenticate';
import {
  authRateLimiter,
  otpSendRateLimiter,
  refreshRateLimiter
} from '../../middleware/rateLimiter';
import {
  loginSchema,
  registerSchema,
  resendOtpSchema,
  verifyEmailSchema,
  verifyLoginOtpSchema
} from './auth.validation';

const router = Router();

// Registration
router.post(
  '/register',
  otpSendRateLimiter,
  validateRequest({ body: registerSchema }),
  AuthController.register
);

router.post(
  '/verify-email',
  authRateLimiter,
  validateRequest({ body: verifyEmailSchema }),
  AuthController.verifyEmail
);

// Login
router.post(
  '/login',
  otpSendRateLimiter,
  validateRequest({ body: loginSchema }),
  AuthController.requestLoginOtp
);

router.post(
  '/verify-login-otp',
  authRateLimiter,
  validateRequest({ body: verifyLoginOtpSchema }),
  AuthController.verifyLoginOtp
);

// Resend OTP
router.post(
  '/resend-otp',
  otpSendRateLimiter,
  validateRequest({ body: resendOtpSchema }),
  AuthController.resendOtp
);

// Token Refresh
router.post('/refresh', refreshRateLimiter, AuthController.refreshToken);

// Logout
router.post('/logout', authenticate, AuthController.logout);
router.post('/logout-all', authenticate, AuthController.logoutAll);

// Current User Profile
router.get('/me', authenticate, AuthController.getMe);

export const authRoutes = router;

