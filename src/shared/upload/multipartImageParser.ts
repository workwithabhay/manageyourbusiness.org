import path from 'path';
import { Request, Response, NextFunction } from 'express';
import { env } from '../../config/env';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export interface ParsedUploadedImage {
  fieldname: string;
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      uploadedFile?: ParsedUploadedImage;
    }
  }
}

/**
 * Zero-dependency streaming multipart/form-data parser tailored for image upload endpoints.
 * Enforces hard binary limits while reading chunks so oversized payloads abort immediately.
 */
export function parseMultipartImageMiddleware(options?: {
  fieldNames?: string[];
  required?: boolean;
  maxBytes?: number;
}) {
  const maxFileBytes = options?.maxBytes ?? env.PAYMENT_PROOF_MAX_BYTES;
  const maxRequestBytes = maxFileBytes + 256 * 1024; // Allow form fields + multipart headers
  const acceptedFields = options?.fieldNames ?? ['screenshot', 'file', 'image', 'qrImage'];
  const required = options?.required ?? true;

  return (req: Request, _res: Response, next: NextFunction): void => {
    const contentType = req.headers['content-type'] || '';

    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      if (required) {
        next(
          new AppError(
            400,
            'Expected multipart/form-data with an image file.',
            ErrorCodes.UPLOAD_INVALID_FILE
          )
        );
        return;
      }
      next();
      return;
    }

    const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    const boundary = boundaryMatch?.[1] || boundaryMatch?.[2];
    if (!boundary) {
      next(new AppError(400, 'Missing multipart boundary.', ErrorCodes.UPLOAD_INVALID_FILE));
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: AppError) => {
      if (settled) return;
      settled = true;
      req.removeAllListeners('data');
      req.removeAllListeners('end');
      req.removeAllListeners('error');
      next(err);
    };

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxRequestBytes) {
        const maxMb = (maxFileBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
        fail(
          new AppError(
            413,
            `Upload exceeds the ${maxMb} MB limit.`,
            ErrorCodes.UPLOAD_FILE_TOO_LARGE
          )
        );
        return;
      }
      chunks.push(chunk);
    });

    req.on('error', () => {
      fail(new AppError(400, 'File upload stream interrupted.', ErrorCodes.UPLOAD_INVALID_FILE));
    });

    req.on('end', () => {
      if (settled) return;
      try {
        const raw = Buffer.concat(chunks);
        const delimiter = Buffer.from(`--${boundary}`, 'latin1');
        const headerSeparator = Buffer.from('\r\n\r\n', 'latin1');

        const parsedBody: Record<string, string> =
          req.body && typeof req.body === 'object' ? { ...(req.body as Record<string, string>) } : {};
        let foundFile: ParsedUploadedImage | undefined;

        let cursor = raw.indexOf(delimiter);
        while (cursor !== -1) {
          const partStart = cursor + delimiter.length;
          // Final boundary ends with `--`
          if (raw[partStart] === 0x2d && raw[partStart + 1] === 0x2d) {
            break;
          }

          // Skip leading CRLF after boundary
          const contentStart =
            raw[partStart] === 0x0d && raw[partStart + 1] === 0x0a ? partStart + 2 : partStart;

          const nextDelimiter = raw.indexOf(delimiter, contentStart);
          if (nextDelimiter === -1) break;

          // Strip trailing CRLF before next delimiter
          const partEnd =
            raw[nextDelimiter - 2] === 0x0d && raw[nextDelimiter - 1] === 0x0a
              ? nextDelimiter - 2
              : nextDelimiter;

          const partBuf = raw.subarray(contentStart, partEnd);
          const sepIdx = partBuf.indexOf(headerSeparator);
          if (sepIdx !== -1) {
            const headersStr = partBuf.subarray(0, sepIdx).toString('utf8');
            const bodyBuf = partBuf.subarray(sepIdx + headerSeparator.length);

            const nameMatch = headersStr.match(/name="([^"]+)"/i);
            const filenameMatch = headersStr.match(/filename="([^"]*)"/i);
            const mimeMatch = headersStr.match(/Content-Type:\s*([^\r\n;]+)/i);

            const fieldname = nameMatch?.[1] || '';

            if (filenameMatch) {
              const originalname = path.basename(filenameMatch[1] || 'upload');
              const mimetype = (mimeMatch?.[1] || 'application/octet-stream').trim().toLowerCase();

              if (
                acceptedFields.includes(fieldname) &&
                bodyBuf.length > 0 &&
                !foundFile
              ) {
                if (bodyBuf.length > maxFileBytes) {
                  const maxMb = (maxFileBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
                  fail(
                    new AppError(
                      413,
                      `Uploaded image exceeds the maximum allowed size of ${maxMb} MB.`,
                      ErrorCodes.UPLOAD_FILE_TOO_LARGE
                    )
                  );
                  return;
                }
                foundFile = {
                  fieldname,
                  originalname,
                  mimetype,
                  buffer: Buffer.from(bodyBuf),
                  size: bodyBuf.length
                };
              }
            } else if (fieldname) {
              parsedBody[fieldname] = bodyBuf.toString('utf8');
            }
          }

          cursor = nextDelimiter;
        }

        req.body = parsedBody;
        req.uploadedFile = foundFile;

        if (required && !foundFile) {
          fail(
            new AppError(
              400,
              'Please attach a payment screenshot image (JPG, JPEG, PNG, or WebP).',
              ErrorCodes.UPLOAD_INVALID_FILE
            )
          );
          return;
        }

        settled = true;
        next();
      } catch {
        fail(
          new AppError(
            400,
            'Failed to parse multipart image upload.',
            ErrorCodes.UPLOAD_INVALID_FILE
          )
        );
      }
    });
  };
}
