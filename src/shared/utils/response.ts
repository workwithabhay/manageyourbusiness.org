import { Response } from 'express';
import { ErrorCode } from '../errors/errorCodes';

export interface ApiResponseMeta {
  requestId?: string;
  timestamp?: string;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  summary?: Record<string, number>;
}

export interface ApiSuccessResponse<T> {
  success: true;
  message: string;
  data: T;
  meta: ApiResponseMeta;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  error: {
    code: ErrorCode;
    details: unknown | null;
  };
  meta: ApiResponseMeta;
}

export class ResponseUtil {
  public static success<T>(
    res: Response,
    data: T,
    message: string = 'Operation completed successfully',
    statusCode: number = 200,
    meta: Partial<ApiResponseMeta> = {}
  ): Response<ApiSuccessResponse<T>> {
    const requestId = (res.locals.requestId as string) || (res.req?.headers['x-request-id'] as string);
    const responsePayload: ApiSuccessResponse<T> = {
      success: true,
      message,
      data,
      meta: {
        requestId,
        ...meta
      }
    };
    return res.status(statusCode).json(responsePayload);
  }

  public static error(
    res: Response,
    message: string,
    statusCode: number = 500,
    errorCode: ErrorCode = 'INTERNAL_SERVER_ERROR' as ErrorCode,
    details: unknown = null,
    meta: Partial<ApiResponseMeta> = {}
  ): Response<ApiErrorResponse> {
    const requestId = (res.locals.requestId as string) || (res.req?.headers['x-request-id'] as string);
    const responsePayload: ApiErrorResponse = {
      success: false,
      message,
      error: {
        code: errorCode,
        details
      },
      meta: {
        requestId,
        ...meta
      }
    };
    return res.status(statusCode).json(responsePayload);
  }
}

