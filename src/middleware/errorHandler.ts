import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { AppError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { ResponseUtil } from '../shared/utils/response';
import { logger } from '../observability/logger';
import { env } from '../config/env';

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void => {
  const requestId = (res.locals.requestId as string) || (req.headers['x-request-id'] as string);

  // 1. Known AppError instances
  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ err, requestId, path: req.path, method: req.method }, err.message);
    } else {
      logger.warn({ errCode: err.errorCode, msg: err.message, requestId, path: req.path }, 'Operational error handled');
    }
    ResponseUtil.error(res, err.message, err.statusCode, err.errorCode, err.details);
    return;
  }

  // 2. Zod Validation Errors
  if (err instanceof ZodError) {
    const formattedErrors = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message
    }));
    ResponseUtil.error(
      res,
      'Invalid input parameters',
      400,
      ErrorCodes.VALIDATION_ERROR,
      formattedErrors
    );
    return;
  }

  // 3. Mongoose Cast Error (Invalid ObjectId): Sanitize values in production
  if (err instanceof mongoose.Error.CastError) {
    const safeDetails = env.NODE_ENV === 'production' ? null : { path: err.path, value: err.value };
    ResponseUtil.error(
      res,
      'Invalid resource identifier format',
      400,
      ErrorCodes.BAD_REQUEST,
      safeDetails
    );
    return;
  }

  // 4. Mongoose Duplicate Key Error (E11000): Avoid returning raw database keyValues in production
  const errAny = err as unknown as { code?: number; keyValue?: Record<string, unknown> };
  if (errAny.code === 11000) {
    const duplicateKey = errAny.keyValue;
    const fieldName = duplicateKey ? Object.keys(duplicateKey)[0] : 'record';
    const safeDetails = env.NODE_ENV === 'production' ? null : duplicateKey;
    ResponseUtil.error(
      res,
      `A record with this ${fieldName} already exists.`,
      409,
      ErrorCodes.RESOURCE_CONFLICT,
      safeDetails
    );
    return;
  }

  // 5. Mongoose Validation Error
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message
    }));
    ResponseUtil.error(
      res,
      'Database validation failed',
      400,
      ErrorCodes.VALIDATION_ERROR,
      details
    );
    return;
  }

  // 6. Unexpected Unhandled Errors: Never leak stack traces in production
  logger.error(
    {
      err: {
        name: err.name,
        message: err.message,
        stack: env.NODE_ENV === 'development' ? err.stack : undefined
      },
      requestId,
      path: req.path,
      method: req.method
    },
    'Unhandled server exception'
  );

  const safeMessage =
    env.NODE_ENV === 'production'
      ? 'An unexpected error occurred. Please contact support.'
      : err.message || 'Internal server error';

  ResponseUtil.error(
    res,
    safeMessage,
    500,
    ErrorCodes.INTERNAL_SERVER_ERROR,
    env.NODE_ENV === 'development' ? err.stack : null
  );
};
