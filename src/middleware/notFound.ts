import { Request, Response } from 'express';
import { ResponseUtil } from '../shared/utils/response';
import { ErrorCodes } from '../shared/errors/errorCodes';

export const notFoundHandler = (req: Request, res: Response): void => {
  ResponseUtil.error(
    res,
    `Route ${req.method} ${req.originalUrl} not found`,
    404,
    ErrorCodes.RESOURCE_NOT_FOUND
  );
};

