import rateLimit from 'express-rate-limit';
import { Request, Response } from 'express';
import { ResponseUtil } from '../shared/utils/response';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { env } from '../config/env';

const rateLimitHandler = (req: Request, res: Response) => {
  ResponseUtil.error(
    res,
    'Too many requests from this IP address. Please try again later.',
    429,
    ErrorCodes.RATE_LIMIT_EXCEEDED
  );
};

// General public API rate limiter (e.g. 100 requests per 15 minutes)
export const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 100,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: rateLimitHandler
});

// Stricter rate limit for authentication attempts (e.g. 10 requests per 15 minutes)
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 15,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: rateLimitHandler
});

// Strict rate limiter for sending OTPs (e.g. 5 requests per hour)
export const otpSendRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : env.OTP_MAX_HOURLY_SENDS,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  keyGenerator: (req) => {
    const email = req.body?.email ? String(req.body.email).toLowerCase().trim() : '';
    return `${req.ip || 'ip'}_${email}`;
  },
  handler: (req, res) => {
    ResponseUtil.error(
      res,
      'Maximum hourly OTP limit reached for this account. Please wait before trying again.',
      429,
      ErrorCodes.AUTH_OTP_RATE_LIMITED
    );
  }
});

// Super Admin strict auth limiter
export const superAdminRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 5,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: (req, res) => {
    ResponseUtil.error(
      res,
      'Super Admin authentication rate limit reached. Access temporarily restricted.',
      429,
      ErrorCodes.RATE_LIMIT_EXCEEDED
    );
  }
});

// Super Admin platform operations limiter
export const superAdminApiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: (req, res) => {
    ResponseUtil.error(
      res,
      'Super Admin platform request rate limit exceeded. Please try again shortly.',
      429,
      ErrorCodes.RATE_LIMIT_EXCEEDED
    );
  }
});

// Dedicated Public Registration submission rate limiter (e.g. 30 submissions per 15 mins)
export const publicRegistrationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: (req, res) => {
    ResponseUtil.error(
      res,
      'Too many registration attempts. Please try again after 15 minutes.',
      429,
      ErrorCodes.SUBMISSION_RATE_LIMITED
    );
  }
});

// Dedicated Public Review submission rate limiter (e.g. 20 submissions per 15 mins)
export const publicReviewRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'test' ? 10000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: false,
  handler: (req, res) => {
    ResponseUtil.error(
      res,
      'Too many review submissions. Please try again after 15 minutes.',
      429,
      ErrorCodes.RATE_LIMIT_EXCEEDED
    );
  }
});
