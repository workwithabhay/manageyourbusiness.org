# Manual UPI Payment Collection & Verification System

This document describes the production architecture, configuration, security guarantees, email notifications, and operational verification steps for the **Manual UPI Payment Collection & Verification** module in ManageKaro (`mbackend` + `managekaro`).

## 1. Architecture Overview

Manual UPI integrates into ManageKaro's existing financial source of truth without duplicating ledgers or invoices:

- **Payment Methods (`paymentMethod.model.ts`, `paymentMethod.service.ts`)**: Stores business-wide defaults (`branchId: null`) and branch-specific UPI configurations (`upiId`, `displayName`, `businessName`, `qrMode`: `DYNAMIC` | `STATIC` | `BOTH`, optional private `staticQrStorageKey`, `instructions`, `isActive`).
- **NPCI UPI Builder (`upi.util.ts`)**: Validates VPA format (`handle@psp`), converts integer paise to INR decimal string safely without floating-point drift, and builds standard `upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...` URIs.
- **Payment Requests (`customerPaymentRequest.model.ts`)**: Links `tenantId`, `customerId`, and `invoiceId` to a public checkout link. Generates a 32-byte cryptographically random token and persists **only** its SHA-256 `tokenHash`. Stores immutable point-in-time `upiId` / `displayName` snapshots alongside fresh invoice totals.
- **Payment Proofs (`paymentProof.model.ts`)**: Captures uploaded screenshot metadata (`storageKey`, `mimeType`, `sizeBytes`, `sha256`), customer-reported UTR (`utrReference`), `submittedAmountPaise`, staff `verifiedAmountPaise`, and lifecycle states (`SUBMITTED`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `SUPERSEDED`). Enforces partial unique index `uniq_active_proof_per_request` to prevent concurrent active proof race conditions.
- **Financial Settlement (`manualUpi.service.ts` -> `PaymentService.recordManualPayment`)**: Approving a proof atomically transitions the proof, invokes `PaymentService.recordManualPayment` (creating `PaymentModel`, `PaymentLedgerEntry`, `PaymentReceipt`, updating invoice `paidAmountPaise` / `outstandingAmountPaise` / `status`), and sends the approval email.

---

## 2. Environment Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PRIVATE_STORAGE_DIR` | `./storage/private` | Private disk directory outside web/static roots for proofs & static UPI QRs |
| `PAYMENT_PROOF_MAX_BYTES` | `5242880` (5 MB) | Max allowed binary image size checked during streaming multipart parsing |
| `PAYMENT_LINK_EXPIRY_HOURS` | `168` (7 days) | Default public payment link expiration lifetime |
| `MEDIA_SIGNED_URL_TTL_SECONDS` | `300` (5 min) | Expiration window for HMAC-SHA256 signed private image URLs |

---

## 3. Automated Payment Link Triggers

When an active UPI configuration exists (resolving **branch-specific** first, then **business-wide default**), payable invoices automatically trigger `ManualUpiService.ensureAutoPaymentRequestForInvoice` in a non-blocking manner across:

1. **Membership Assignment, Renewal & Period Billing** (`customerMembership.service.ts`)
2. **Custom Charge Invoice Creation** (`customCharge.service.ts`)
3. **Electricity Meter Billing Invoice** (`meterReading.service.ts`)
4. **Customer Payment Reminders** (`customerPaymentReminder.job.ts` embeds the active link into reminder emails)

If a business has **no** active Manual UPI method configured, invoice/membership workflows succeed normally without failing or generating broken links. Razorpay online checkout (`POST /api/v1/payments/order`) continues to coexist on the same invoices.

---

## 4. Transactional Email Templates (`manualPaymentTemplates.ts`)

1. **`renderPaymentRequestEmail`**: Sent when a new/rotated payment link is generated (`Complete Your Membership Payment` or `Complete Your Payment`), with invoice number, description, due date, payable amount, optional UPI instructions, and CTA button to `/pay/{token}`.
2. **`renderProofSubmittedEmail`**: Confirmation sent to the customer upon screenshot submission, including submitted amount, UTR reference (if provided), and verification pending status.
3. **`renderPaymentApprovedEmail`**: Sent after staff approval, reporting verified amount, receipt/payment reference, and whether the invoice is now `PAID` or has an updated remaining balance (partial payment).
4. **`renderPaymentRejectedEmail`**: Sent after staff rejection with the explicit staff `reason` and direct CTA back to the same `/pay/{token}` link for screenshot resubmission.

All dynamic strings in email templates pass through HTML character escaping (`escapeHtml`).

---

## 5. Upload, Media & Token Security Controls

- **Streaming Multipart Parser (`multipartImageParser.ts`)**: Reads raw `multipart/form-data` streams without storing untrusted temp files, enforces header Content-Length + byte-counting limits (`maxBytes + 256KB`), rejects multi-file abuse, and avoids extra parser dependencies.
- **Magic-Byte Inspection (`privateStorage.service.ts`)**: Inspects actual file header bytes (PNG, JPEG, WebP) rather than trusting browser MIME headers or filenames. Rejects SVG, HTML, PDF, and executable payloads.
- **Private Storage & Path Guard**: Stores files under randomized UUID directory keys (`<tenantId>/<folder>/<uuid>.<ext>`) with resolved-path containment checks inside `PRIVATE_STORAGE_DIR`.
- **HMAC Signed Media URLs**: `/api/v1/public/payment/media/:signedToken` verifies constant-time HMAC-SHA256 signature and expiration (`ttl`), and sets `Cache-Control: private, no-store` plus `Cross-Origin-Resource-Policy: cross-origin` so authenticated/public frontends can display images without making storage public.
- **Token Security**: Public links (`/pay/:token`) hash the raw token using SHA-256 before querying MongoDB; plaintext tokens are never stored in the database or emitted into API logs.
- **Rate Limiting**: Public GET and proof upload/resubmit endpoints are guarded by `publicPaymentRateLimiter` and `publicPaymentProofUploadRateLimiter`.

---

## 6. External Staging Verification Checklist

Before going live in production, verify these real-world dependencies in staging:

1. **Mobile UPI Intent Testing**: Open `/pay/:token` on physical Android & iOS devices and verify PhonePe, Google Pay, Paytm, and BHIM deep-link launch and QR scanning with an active merchant/business VPA.
2. **Real Bank Settlement & UTR Matching**: Complete a live ₹1–₹10 UPI test transfer and verify the generated UTR/transaction reference matches staff review in `Payments → Pending Verification`.
3. **Production Email Delivery**: Confirm live SMTP/ZeptoMail credentials deliver `renderPaymentRequestEmail`, `renderProofSubmittedEmail`, `renderPaymentApprovedEmail`, and `renderPaymentRejectedEmail` cleanly without spam-folder issues (`FRONTEND_URL` set to the production `https://` origin).
4. **HTTPS & Persistent Media Volume**: Run both frontend and backend behind HTTPS (`Strict` / `Secure` cookies and `upi://` intent reliability on mobile browsers) and mount persistent storage (or migrate `privateStorage.service.ts` to private S3/GCS bucket) for `PRIVATE_STORAGE_DIR`.

