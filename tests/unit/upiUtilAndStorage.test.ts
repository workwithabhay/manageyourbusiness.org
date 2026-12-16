import {
  buildUpiPaymentUri,
  formatPaiseToDisplayInr,
  formatPaiseToUpiAmountString,
  normalizeAndValidateUpiId,
  sanitizePlainText
} from '../../src/modules/payments/upi.util';
import { PrivateStorageService } from '../../src/shared/storage/privateStorage.service';

describe('Unit: UPI Utilities & Private Storage Security', () => {
  it('validates and normalizes valid UPI IDs while rejecting unsafe/malformed VPAs', () => {
    expect(normalizeAndValidateUpiId('  ABCFitness@OKAxis ')).toBe('abcfitness@okaxis');
    expect(normalizeAndValidateUpiId('john.doe-1@ybl')).toBe('john.doe-1@ybl');
    expect(normalizeAndValidateUpiId('bad..vpa@okaxis')).toBeNull();
    expect(normalizeAndValidateUpiId('noatsign')).toBeNull();
    expect(normalizeAndValidateUpiId('hack&am=1@okaxis')).toBeNull();
    expect(normalizeAndValidateUpiId('space vpa@ybl')).toBeNull();
  });

  it('builds URL-encoded NPCI UPI URIs using exact integer paise math', () => {
    expect(formatPaiseToUpiAmountString(100000)).toBe('1000.00');
    expect(formatPaiseToUpiAmountString(50050)).toBe('500.50');
    expect(formatPaiseToDisplayInr(100000)).toBe('₹1,000');
    expect(formatPaiseToDisplayInr(50050)).toBe('₹500.50');

    const uri = buildUpiPaymentUri({
      upiId: 'abcfitness@okaxis',
      payeeName: 'ABC Fitness & Spa',
      amountPaise: 100000,
      transactionNote: 'INV-2026-000001 PAYREQ-2026-000001'
    });
    expect(uri).toContain('upi://pay?');
    expect(uri).toContain('pa=abcfitness%40okaxis');
    expect(uri).toContain('pn=ABC%20Fitness%20%26%20Spa');
    expect(uri).toContain('am=1000.00');
    expect(uri).toContain('cu=INR');
    expect(uri).toContain('tn=INV-2026-000001%20PAYREQ-2026-000001');
  });

  it('sanitizes control characters and angle brackets', () => {
    expect(sanitizePlainText('Gym <script>alert(1)</script>\n\rPay')).toBe(
      'Gym script alert(1) /script Pay'
    );
  });

  it('detects authentic PNG/JPEG/WebP magic bytes and rejects spoofed/executable files', () => {
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
    ]);
    const validJpg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01
    ]);
    const validWebp = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50
    ]);
    const fakeExe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00<script>alert(1)</script>');

    expect(PrivateStorageService.validateImageBuffer(validPng, 'image/png')).toBe('image/png');
    expect(PrivateStorageService.validateImageBuffer(validJpg, 'image/jpeg')).toBe('image/jpeg');
    expect(PrivateStorageService.validateImageBuffer(validWebp, 'image/webp')).toBe('image/webp');
    expect(() => PrivateStorageService.validateImageBuffer(fakeExe, 'image/png')).toThrow();
    expect(() =>
      PrivateStorageService.validateImageBuffer(validPng, 'image/jpeg')
    ).toThrow();
  });

  it('signs and verifies short-lived tenant-bound media tokens', () => {
    const token = PrivateStorageService.createSignedMediaToken({
      storageKey: 'abc/payment-proofs/123.png',
      tenantId: 'tenant-1',
      mimeType: 'image/png',
      ttlSeconds: 60
    });
    const verified = PrivateStorageService.verifySignedMediaToken(token, 'tenant-1');
    expect(verified.k).toBe('abc/payment-proofs/123.png');
    expect(() =>
      PrivateStorageService.verifySignedMediaToken(token, 'tenant-2')
    ).toThrow();
    expect(() =>
      PrivateStorageService.verifySignedMediaToken(`${token}tampered`)
    ).toThrow();
  });
});

