export const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;

/**
 * Normalizes and validates a UPI ID (Virtual Payment Address).
 */
export function normalizeAndValidateUpiId(rawUpiId: string): string | null {
  const cleaned = String(rawUpiId || '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 320) return null;
  if (!UPI_VPA_REGEX.test(cleaned)) return null;
  // Disallow consecutive dots or query-delimiter spoofing
  if (cleaned.includes('..') || /[?&=&#\s]/.test(cleaned)) return null;
  const parts = cleaned.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  // Handle / PSP domain must start and end with alphanumeric
  if (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(parts[1]) && !/^[a-z0-9]{2,}$/.test(parts[1])) {
    return null;
  }
  return cleaned;
}

/**
 * Strips control characters and unsafe markup from display names / notes.
 */
export function sanitizePlainText(value: string, maxLength: number = 150): string {
  return String(value || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Converts integer paise to exact fixed-decimal rupee string for UPI NPCI URI `am`.
 * Uses pure integer division/modulo (zero floating-point drift).
 */
export function formatPaiseToUpiAmountString(amountPaise: number): string {
  const safe = Math.max(0, Math.round(Number(amountPaise) || 0));
  const rupees = Math.floor(safe / 100);
  const paise = safe % 100;
  return `${rupees}.${String(paise).padStart(2, '0')}`;
}

export function formatPaiseToDisplayInr(amountPaise: number): string {
  const safe = Math.round(Number(amountPaise) || 0);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const rupees = Math.floor(abs / 100);
  const paise = abs % 100;
  const formattedRupees = rupees.toLocaleString('en-IN');
  return paise === 0
    ? `${sign}₹${formattedRupees}`
    : `${sign}₹${formattedRupees}.${String(paise).padStart(2, '0')}`;
}

/**
 * Builds standard NPCI UPI payment URI:
 * upi://pay?pa=UPI_ID&pn=BUSINESS_NAME&am=AMOUNT&cu=INR&tn=PAYMENT_REFERENCE
 */
export function buildUpiPaymentUri(params: {
  upiId: string;
  payeeName: string;
  amountPaise: number;
  transactionNote: string;
  transactionRef?: string;
}): string {
  const pa = encodeURIComponent(params.upiId.trim());
  const pn = encodeURIComponent(sanitizePlainText(params.payeeName, 80) || 'ManageKaro Merchant');
  const am = encodeURIComponent(formatPaiseToUpiAmountString(params.amountPaise));
  const tn = encodeURIComponent(sanitizePlainText(params.transactionNote, 50) || 'Invoice Payment');
  const trPart = params.transactionRef
    ? `&tr=${encodeURIComponent(sanitizePlainText(params.transactionRef, 35))}`
    : '';
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}${trPart}`;
}

