import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { env } from '../../config/env';
import { AppError, ForbiddenError, ValidationError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export type AllowedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface StoredPrivateFile {
  storageKey: string;
  mimeType: AllowedImageMime;
  sizeBytes: number;
}

interface SignedMediaPayload {
  k: string; // storageKey
  t: string; // tenantId
  m: AllowedImageMime;
  exp: number; // unix epoch seconds
  n: string; // nonce
}

const MIME_TO_EXT: Record<AllowedImageMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

export class PrivateStorageService {
  private static getBaseDir(): string {
    return path.resolve(env.PRIVATE_STORAGE_DIR);
  }

  private static getSigningSecret(): string {
    return crypto
      .createHash('sha256')
      .update(`${env.JWT_ACCESS_SECRET}:private-media-signing-key`)
      .digest('hex');
  }

  /**
   * Inspects file magic bytes to verify genuine JPEG, PNG, or WebP images
   * and reject spoofed extensions, SVG/HTML, or executable payloads.
   */
  public static detectImageMimeFromMagicBytes(buffer: Buffer): AllowedImageMime | null {
    if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
      return null;
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return 'image/png';
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }

    // WebP: RIFF....WEBP
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }

    return null;
  }

  /**
   * Validates image size, MIME declaration, and genuine binary magic bytes.
   */
  public static validateImageBuffer(
    buffer: Buffer,
    declaredMime?: string,
    maxBytes: number = env.PAYMENT_PROOF_MAX_BYTES
  ): AllowedImageMime {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError(400, 'Uploaded image file is empty.', ErrorCodes.UPLOAD_INVALID_FILE);
    }

    if (buffer.length > maxBytes) {
      const maxMb = (maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
      throw new AppError(
        413,
        `Uploaded image exceeds the maximum allowed size of ${maxMb} MB.`,
        ErrorCodes.UPLOAD_FILE_TOO_LARGE
      );
    }

    const detected = this.detectImageMimeFromMagicBytes(buffer);
    if (!detected) {
      throw new AppError(
        400,
        'Unsupported or invalid image file. Only genuine JPG, JPEG, PNG, and WebP images are allowed.',
        ErrorCodes.UPLOAD_INVALID_FILE
      );
    }

    if (declaredMime) {
      const norm = declaredMime.toLowerCase().trim();
      const allowedDeclared = new Set([
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'application/octet-stream'
      ]);
      if (!allowedDeclared.has(norm)) {
        throw new AppError(
          400,
          'Invalid file MIME type. Only JPG, JPEG, PNG, and WebP images are accepted.',
          ErrorCodes.UPLOAD_INVALID_FILE
        );
      }
      if (norm !== 'application/octet-stream') {
        const normalizedDeclared = norm === 'image/jpg' ? 'image/jpeg' : norm;
        if (normalizedDeclared !== detected) {
          throw new AppError(
            400,
            'File content does not match the declared image format.',
            ErrorCodes.UPLOAD_INVALID_FILE
          );
        }
      }
    }

    return detected;
  }

  private static resolveSafePath(storageKey: string): string {
    const baseDir = this.getBaseDir();
    const normalized = storageKey.replace(/^\/+/, '');
    if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
      throw new ValidationError('Invalid storage key.');
    }
    const resolved = path.resolve(baseDir, normalized);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new ValidationError('Invalid storage path boundary.');
    }
    return resolved;
  }

  /**
   * Saves validated binary image to private storage with a randomized non-guessable filename.
   */
  public static async saveImage(params: {
    tenantId: string;
    category: 'payment-proofs' | 'payment-qrs';
    buffer: Buffer;
    declaredMime?: string;
    maxBytes?: number;
  }): Promise<StoredPrivateFile> {
    const mimeType = this.validateImageBuffer(
      params.buffer,
      params.declaredMime,
      params.maxBytes ?? env.PAYMENT_PROOF_MAX_BYTES
    );

    const ext = MIME_TO_EXT[mimeType];
    const tenantHash = crypto
      .createHash('sha256')
      .update(params.tenantId)
      .digest('hex')
      .slice(0, 16);
    const filename = `${crypto.randomUUID()}.${ext}`;
    const storageKey = `${tenantHash}/${params.category}/${filename}`;
    const fullPath = this.resolveSafePath(storageKey);

    await fs.mkdir(path.dirname(fullPath), { recursive: true, mode: 0o750 });
    await fs.writeFile(fullPath, params.buffer, { mode: 0o640 });

    return {
      storageKey,
      mimeType,
      sizeBytes: params.buffer.length
    };
  }

  public static async readImage(storageKey: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(storageKey);
    try {
      return await fs.readFile(fullPath);
    } catch {
      throw new AppError(404, 'Stored media file not found.', ErrorCodes.RESOURCE_NOT_FOUND);
    }
  }

  public static async deleteFileQuietly(storageKey?: string): Promise<void> {
    if (!storageKey) return;
    try {
      const fullPath = this.resolveSafePath(storageKey);
      await fs.unlink(fullPath);
    } catch {
      // Ignore cleanup failures
    }
  }

  /**
   * Creates a short-lived HMAC-SHA256 signed token bound to tenantId and storageKey.
   */
  public static createSignedMediaToken(params: {
    storageKey: string;
    tenantId: string;
    mimeType: AllowedImageMime;
    ttlSeconds?: number;
  }): string {
    const ttl = params.ttlSeconds ?? env.MEDIA_SIGNED_URL_TTL_SECONDS;
    const payload: SignedMediaPayload = {
      k: params.storageKey,
      t: params.tenantId,
      m: params.mimeType,
      exp: Math.floor(Date.now() / 1000) + ttl,
      n: crypto.randomBytes(8).toString('hex')
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.getSigningSecret())
      .update(encoded)
      .digest('base64url');
    return `${encoded}.${sig}`;
  }

  public static buildSignedMediaUrl(params: {
    storageKey: string;
    tenantId: string;
    mimeType: AllowedImageMime;
    ttlSeconds?: number;
  }): string {
    const token = this.createSignedMediaUrlToken(params);
    const base = env.API_BASE_URL.replace(/\/+$/, '');
    return `${base}/public/payment/media/${token}`;
  }

  public static createSignedMediaUrlToken(params: {
    storageKey: string;
    tenantId: string;
    mimeType: AllowedImageMime;
    ttlSeconds?: number;
  }): string {
    return this.createSignedMediaToken(params);
  }

  public static verifySignedMediaToken(
    token: string,
    expectedTenantId?: string
  ): SignedMediaPayload {
    if (!token || typeof token !== 'string' || !token.includes('.')) {
      throw new AppError(403, 'Invalid media access signature.', ErrorCodes.MEDIA_URL_INVALID);
    }

    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new AppError(403, 'Invalid media access signature.', ErrorCodes.MEDIA_URL_INVALID);
    }

    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.getSigningSecret())
      .update(encoded)
      .digest('base64url');

    try {
      const a = Buffer.from(sig, 'utf8');
      const b = Buffer.from(expectedSig, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new AppError(403, 'Invalid media access signature.', ErrorCodes.MEDIA_URL_INVALID);
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(403, 'Invalid media access signature.', ErrorCodes.MEDIA_URL_INVALID);
    }

    let payload: SignedMediaPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedMediaPayload;
    } catch {
      throw new AppError(403, 'Malformed media token payload.', ErrorCodes.MEDIA_URL_INVALID);
    }

    if (!payload.k || !payload.t || !payload.m || !payload.exp) {
      throw new AppError(403, 'Incomplete media token payload.', ErrorCodes.MEDIA_URL_INVALID);
    }

    if (Math.floor(Date.now() / 1000) > payload.exp) {
      throw new AppError(403, 'Media link has expired. Refresh to obtain a new link.', ErrorCodes.MEDIA_URL_EXPIRED);
    }

    if (expectedTenantId && payload.t !== expectedTenantId) {
      throw new ForbiddenError('Cross-tenant media access forbidden.', ErrorCodes.CROSS_TENANT_ACCESS_DENIED);
    }

    return payload;
  }
}

