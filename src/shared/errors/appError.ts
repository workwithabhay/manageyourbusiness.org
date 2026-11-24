import { ErrorCode, ErrorCodes } from './errorCodes';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: ErrorCode;
  public readonly details: unknown | null;
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    message: string,
    errorCode: ErrorCode = ErrorCodes.INTERNAL_SERVER_ERROR,
    details: unknown = null,
    isOperational: boolean = true
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    this.isOperational = isOperational;

    Object.setPrototypeOf(this, new.target.prototype);
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message: string = 'Validation failed', details: unknown = null) {
    super(400, message, ErrorCodes.VALIDATION_ERROR, details);
  }
}

export class AuthenticationError extends AppError {
  constructor(
    message: string = 'Authentication required',
    errorCode: ErrorCode = ErrorCodes.AUTH_UNAUTHORIZED,
    details: unknown = null
  ) {
    super(401, message, errorCode, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message: string = 'Permission denied',
    errorCode: ErrorCode = ErrorCodes.AUTH_FORBIDDEN,
    details: unknown = null
  ) {
    super(403, message, errorCode, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string = 'Resource not found', errorCode: ErrorCode = ErrorCodes.RESOURCE_NOT_FOUND) {
    super(404, message, errorCode);
  }
}

export class ConflictError extends AppError {
  constructor(message: string = 'Resource conflict', errorCode: ErrorCode = ErrorCodes.RESOURCE_CONFLICT) {
    super(409, message, errorCode);
  }
}

export class TenantSuspendedError extends AppError {
  constructor(message: string = 'Your business account is suspended. Please contact platform administrator.') {
    super(403, message, ErrorCodes.TENANT_SUSPENDED);
  }
}

export class SubscriptionExpiredError extends AppError {
  constructor(message: string = 'Your subscription or trial has expired. Please renew to continue accessing business operations.') {
    super(403, message, ErrorCodes.SUBSCRIPTION_EXPIRED);
  }
}

export class RateLimitError extends AppError {
  constructor(message: string = 'Too many requests. Please try again later.') {
    super(429, message, ErrorCodes.RATE_LIMIT_EXCEEDED);
  }
}

