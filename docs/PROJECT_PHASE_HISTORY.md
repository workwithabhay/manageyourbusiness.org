# Project Phase History & Implementation Log

## Phase Overview

The project is structured into 7 distinct commercial-grade phases:
1. **Phase 1** — Foundation, Authentication, Authorization, Business Onboarding and SaaS Subscription Foundation.
2. **Phase 2** — Customer Management, Custom Registration Forms and Registration QR.
3. **Phase 3** — Memberships, Plans, Custom Charges, Billing Cycles and Invoice Engine.
4. **Phase 4** — QR Attendance, Location Verification, Check-in/Check-out and Attendance Logs.
5. **Phase 5** — Reviews, Feedback Collection, Review QR and Google Business Integration.
6. **Phase 6** — Customer Payments, Payment Integration, Reminders, Overdue and Defaulter Automation.
7. **Phase 7** — Super Admin, Analytics, Reporting, Security Hardening and Production Readiness.

---

## Phase 1: Foundation, Authentication, Onboarding & SaaS Subscriptions
- **Status**: `COMPLETED — VERIFIED`
- **Completed On**: 2026-11-24
- **Verification**: 38 automated tests passed across 10 test suites (Unit, Integration, Security, Concurrency, Recovery).
- **Key Modules Delivered**:
  - Multi-tenant tenant/branch/user logical scoping.
  - Layered middleware (`authenticate`, `resolveTenant`, `requireMembership`, `tenantStatusGuard`, `subscriptionGuard`).
  - Passwordless 6-digit email OTP authentication with HMAC-SHA256 peppering and 60-second cooldown.
  - Rotating refresh tokens with token reuse detection and instant session revocation.
  - Recoverable atomic business onboarding via `PendingRegistrationModel` and MongoDB replica set transactions.
  - Seeded SaaS subscription plans (Starter ₹299, Growth ₹799, Business ₹1,099) with 30-day trials and expiration gating.
  - Multi-instance safe distributed reminder engine with `ReminderClaimModel` and `DistributedLock`.
  - Super Admin governance endpoints for business suspension and reactivation.

---

## Phase 2: Customer Management, Custom Registration Forms & Registration QR
- **Status**: `COMPLETED — VERIFIED`
- **Completed On**: 2026-11-24
- **Verification**: 36 automated tests passed across 6 test suites; 74/74 cumulative tests passing (100%).
- **Key Modules Delivered**:
  - Full Customer model with structured personal identity, canonical phone/email normalization, multi-part address, emergency contact, custom dynamic fields dictionary, and status lifecycle (`ACTIVE`, `INACTIVE`, `ARCHIVED`).
  - Server-side pagination and multi-field search engine (`fullName`, `customerCode`, `phone`, `email`).
  - Safe partial updates protecting core identity and immutable fields.
  - Industry registration form builder with 5 pre-configured templates (`GYM`, `PG_HOSTEL`, `LIBRARY`, `YOGA`, `GENERAL`, `CUSTOM`).
  - Form versioning engine with immutable published snapshot collection (`RegistrationFormVersionModel`).
  - Atomic single-active-form guarantee per tenant backed by MongoDB partial unique indexing and transaction serialization.
  - Registration QR code retrieval and token rotation API generating unpredictable 64-character public URLs.
  - Public registration portal with dynamic schema validation, tenant/subscription gating, tenant-scoped duplicate detection, idempotency key replay, email confirmations, and WhatsApp Click-to-Chat handoff URLs.
  - Full RBAC integration aligned with Phase 1 roles (`OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`).
  - Complete completion report documented in `docs/PHASE_2_COMPLETION_REPORT.md`.

---

## Phase 3: Memberships, Plans, Custom Charges, Billing Cycles and Invoice Engine
- **Status**: `COMPLETED — AUDITED & VERIFIED`
- **Completed On**: 2026-11-25
- **Final Audit Report**: `docs/PHASE_3_FINAL_BILLING_AUDIT.md` (Verdict: `PHASE 3 ACCEPTED`)
- **Verification**: 59 automated tests passed across 7 test suites; 133/133 cumulative tests passing (100% across 23 test files).
- **Key Modules Delivered**:
  - Business-configurable Membership Plans with flexible durations (`DAYS`, `MONTHS`, `YEARS`), integer minor units (paise), currency support, branch restrictions, and immutable plan snapshotting.
  - Custom Charges module supporting `ONE_TIME`, `RECURRING`, and `PER_MEMBERSHIP_PERIOD` charges with branch restrictions and charge snapshots.
  - Centralized, UTC-accurate calendar arithmetic engine (`DateArithmetic`) handling leap years, variable month lengths, anchored period calculation, and month-end date clamping (e.g. Jan 31 + 1 month = Feb 28/29, Jan 31 + 2 months = Mar 31) without calendar drift.
  - Recurring Billing Engine decoupling commitment duration from payment frequency (e.g., 1-year pass billed monthly into 12 periods) with subsequent period invoice generation (`POST /api/v1/memberships/:id/billing-periods/next-invoice`) applying only recurring charges.
  - Authoritative Pricing Calculation Engine (`PricingCalculationService`) with minor-unit arithmetic, fixed and percentage discounts, tax rate calculations, and deterministic rounding.
  - Customer Membership Management (`CustomerMembershipModel`) with full lifecycle state machine (`SCHEDULED`, `ACTIVE`, `EXPIRED`, `CANCELLED`, `ON_HOLD`), overlap prevention policy, pause/resume with end-date extension, audit-tracked cancellations, and idempotent renewals preserving recurring charges.
  - Atomic Invoice Engine (`InvoiceModel`, `InvoiceCounterModel`) with tenant-scoped sequential numbering (`INV-YYYY-XXXXXX`), immutable line-item snapshots, business/customer snapshots, safe audit-logged void workflows, and formatted HTML/print document rendering.
  - Partial filter expression indexing (`partialFilterExpression: { idempotencyKey: { $type: 'string' } }`) guaranteeing MongoDB compound unique idempotency safety.
  - Customer detail view enrichment (`GET /api/v1/customers/:id`) automatically returning membership and invoice history.
  - Full RBAC integration aligned with Phase 1 roles (`OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`).
  - Comprehensive documentation in `docs/PHASE_3_COMPLETION_REPORT.md` and `docs/PHASE_3_FINAL_BILLING_AUDIT.md`.
  - Deliver automated unit, integration, security, concurrency, recurring billing, and regression test suites.

---

## Phase 4: QR Attendance, Location Verification, Check-in/Check-out and Attendance Logs
- **Status**: `COMPLETED — AUDITED & VERIFIED`
- **Completed On**: 2026-11-26
- **Final Audit Report**: `docs/PHASE_4_FINAL_AUDIT.md` (Verdict: `PHASE 4 ACCEPTED`)
- **Completion Report**: `docs/PHASE_4_COMPLETION_REPORT.md`
- **Verification**: 51 automated tests passed across 4 test suites; 184/184 cumulative tests passing (100% across 27 test files).
- **Key Modules Delivered**:
  - Precision Geolocation Utility (`calculateDistance`, `validateGeofence`) using the spherical Haversine formula ($R=6,371,000$m), coordinate range validation, and branch-configurable radius and accuracy thresholds.
  - Branch Geofence Configuration supporting `STRICT`, `RELAXED`, and `DISABLED` location policies with optional manual override permissions.
  - Cryptographically secure Attendance QR Code Engine with 32-byte crypto random tokens, SHA-256 token hashing, single active QR enforcement via MongoDB partial unique index, rotation, and deactivation.
  - Customer Check-In Engine (`POST /api/v1/attendance/check-in`) with branch geofence verification, tenant membership policy check (`REQUIRE_ACTIVE_MEMBERSHIP`), duplicate open session prevention, and idempotency key support.
  - Customer Check-Out Engine (`POST /api/v1/attendance/check-out`) with server-calculated duration, auto-closure of open session, and support for explicit session IDs or automatic resolution.
  - MongoDB Partial Unique Index on `{ tenantId: 1, customerId: 1, status: 1 }` with `partialFilterExpression: { status: 'OPEN' }`, physically preventing concurrent open sessions at the database engine level.
  - Live Facility Occupancy (`GET /api/v1/attendance/current`) computing dynamic elapsed duration per customer and total headcount.
  - Customer Personal Attendance Views (`GET /api/v1/attendance/my-current`, `GET /api/v1/attendance/my-history`) scoped to the authenticated customer user.
  - Multi-Dimensional Staff Attendance Logs and Aggregation Reports (`GET /api/v1/attendance`, `GET /api/v1/attendance/:id`, `GET /api/v1/attendance/reports/summary`, `GET /api/v1/customers/:id/attendance`).
  - Manual Attendance Operations (`POST /api/v1/attendance/manual`, `PATCH /api/v1/attendance/:id/manual-close`, `PATCH /api/v1/attendance/:id/correct`, `POST /api/v1/attendance/:id/void`) with mandatory staff reasoning and audit trail tracking.
  - Coordinate privacy protection redacting raw coordinates from all audit logs.
  - Comprehensive unit, integration, security, and concurrency test suites.

---

## Phase 5: Reviews, Feedback Collection, Review QR and Google Business Integration
- **Status**: `COMPLETED — AUDITED & VERIFIED`
- **Completed On**: 2026-11-26
- **Final Audit Report**: `docs/PHASE_5_FINAL_AUDIT.md` (Verdict: `ALL AUDIT CHECKS PASS — PHASE 5 ACCEPTED`)
- **Completion Report**: `docs/PHASE_5_COMPLETION_REPORT.md`
- **Verification**: 53 automated tests passed across 4 test suites; 237/237 cumulative tests passing (100% across 31 test files).
- **Key Modules Delivered**:
  - Secure Review QR Subsystem (`ReviewQrModel`) using 32-byte crypto random tokens, SHA-256 one-way hashing (`tokenHash`), instant rotation, deactivation, and schema-level tokenHash redaction.
  - Public Review Landing Portal (`GET /api/v1/public/reviews/:token`) providing tenant/branch branding, greeting, and custom theme without leaking internal IDs or staff secrets.
  - Unconditional Anti-Review Gating Google Business Review Integration (`POST /api/v1/public/reviews/:token/submit`): 1-star, 2-star, 3-star, 4-star, and 5-star ratings unconditionally receive the identical Google review URL and invitation without any redirection or suppression.
  - Customer Review Submission Engine with optional CRM customer resolution (normalized phone/email linking), anonymous submission support, rate limiting (`publicReviewRateLimiter`), and MongoDB compound partial unique idempotency (`{ tenantId: 1, idempotencyKey: 1 }`).
  - Private Feedback & Service Recovery Management (`ReviewFeedbackModel`) supporting multi-stage lifecycle (`NEW`, `UNDER_REVIEW`, `CONTACTED`, `RESOLVED`, `CLOSED`), resolution notes, staff tracking, and private internal notes (`ReviewInternalNoteModel`).
  - Review Analytics & Metrics Engine (`GET /api/v1/reviews/analytics`) utilizing a single MongoDB aggregation pipeline with multi-facet grouping for average ratings, 1-to-5 star distribution, volume trends, branch breakdowns, and service recovery resolution rates.
  - Multi-industry adaptability across Gyms, PGs, Hostels, Libraries, Yoga Studios, Salons, and Wellness Centers without hardcoded industry terms.
  - Strict input sanitization rejecting non-HTTPS or script schemes in Google review URLs (`javascript:`, `http://`, data URIs).
  - Comprehensive test suite covering unit validation, full integration lifecycle, security/anti-gating guarantees, and high concurrency deduplication.

---

## Phase 6: Customer Payments, Payment Integration, Reminders, Overdue and Defaulter Automation
- **Status**: `COMPLETED — AUDITED & VERIFIED`
- **Completed On**: 2026-11-26
- **Final Audit Report**: `docs/PHASE_6_FINAL_AUDIT.md` (Verdict: `ALL AUDIT CHECKS PASS — PHASE 6 ACCEPTED`)
- **Completion Report**: `docs/PHASE_6_COMPLETION_REPORT.md`
- **Verification**: 33 automated tests passed across 5 test suites (including 14 dedicated financial/security/concurrency audit tests); 270/270 cumulative tests passing (100% across 36 test files).
- **Key Modules Delivered & Audit Hardening**:
  - Financial ledger storing and computing all monetary quantities in integer minor units (paise for INR).
  - Invoice status reconciliation state machine (`ISSUED`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `VOID`) via document pre-save hook and query middleware `pre(['updateOne', 'findOneAndUpdate'])` preventing query-level bypass.
  - Concurrency-safe atomic conditional allocations (`outstandingBalance: { $gte: alloc.amount }`) eliminating over-allocation race conditions under simultaneous payments.
  - Concurrency-safe atomic sequential numbering for payments (`PAY-YYYY-XXXXXX`) and receipts (`REC-YYYY-XXXXXX`) via `PaymentCounterModel`.
  - Immutable payment receipts (`PaymentReceiptModel`) snapshotting business profile, customer identity, payment details, and invoice allocations.
  - Reversible payment refund processing restoring invoice outstanding balances, transitioning statuses, and cancelling receipts upon full refund.
  - Payment gateway abstraction (`IPaymentGatewayProvider`) with `RazorpayProvider` and `MockGatewayProvider`, complete with production-mode safeguard blocking mock gateway instantiation.
  - Cryptographic timing-safe payment signature verification using `crypto.timingSafeEqual` with buffer length check.
  - Raw request buffer (`req.rawBody`) HMAC-SHA256 webhook signature verification with `WebhookEventModel` deduplication and out-of-order `payment.failed` event rejection (`ignored_already_successful`).
  - Multi-instance distributed customer payment reminder job (`CustomerPaymentReminderJob`) claiming milestones (`3_DAY_BEFORE`, `1_DAY_BEFORE`, `DUE_DATE`, `1_DAY_OVERDUE`, `2_DAY_OVERDUE`, `3_DAY_OVERDUE`, `7_DAY_DEFAULTER`) via `CustomerPaymentReminderClaimModel` compound unique constraints, complete with pre-dispatch balance checks and crashed-worker recovery for claims stuck $> 10$ minutes.
  - Customer defaulter automation (`CustomerModel.isDefaulter`) tracking an auditable `defaulterHistory` array and auto-clearing only upon full resolution of all overdue tenant debts.
  - Sub-meter electricity billing module (`MeterReadingModel`), consumption unit math, paise charge calculation, and concurrency-safe conversion into official invoices (`generateInvoiceForReading`) with deterministic idempotency keys.
  - Customer IDOR access control enforcing that authenticated customers can only access their own payments and receipts.
  - Financial analytics endpoint (`GET /api/v1/payments/analytics`) aggregating total collections, refunds, net revenue, payment method breakdowns, outstanding debts, and defaulter metrics.
  - Full RBAC integration aligned with Phase 1–5 roles (`OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`, `CUSTOMER`).

---

## Phase 7: Super Admin, Platform Analytics, Security Hardening & Production Readiness
- **Status**: `COMPLETED — AUDITED & PRODUCTION-READY`
- **Completed On**: 2026-11-27
- **Final Audit Report**: `docs/PHASE_7_FINAL_AUDIT.md` (Verdict: `ALL AUDIT CHECKS PASS — PHASE 7 PRODUCTION READY`)
- **Completion Report**: `docs/PHASE_7_COMPLETION_REPORT.md`
- **Verification**: 23 automated tests passed in dedicated Phase 7 suite; 293/293 cumulative tests passing (100% pass rate across 37 test files).
- **Key Modules Delivered & Audit Hardening**:
  - Super Admin Allowlist Architecture (`SUPER_ADMIN_EMAILS`, `SUPER_ADMIN_EMAIL`), passwordless 6-digit OTP verification with HMAC-SHA256 peppered hashing, atomic single-use consumption, and rate limiting.
  - Real-time allowlist revalidation on every privileged request (`requireSuperAdmin`) denying revoked administrators instantly without requiring token expirations.
  - Strict Privilege & Session Boundary Isolation: Ordinary tenant accounts and tenant tokens (even for allowlisted emails) are strictly rejected from platform governance routes. Only authentications minted through `/api/v1/super-admin/auth/verify-otp` (`role: SUPER_ADMIN`, `platformRole: SUPER_ADMIN`, `tenantId: null`) can access Super Admin APIs.
  - Cross-Tenant Platform Dashboard (`GET /api/v1/super-admin/dashboard/overview`) aggregating business metrics, cross-tenant customer figures, SaaS subscription distributions, verified revenue, and operational health with live MongoDB ping latency.
  - Verified Revenue Engine strictly distinguishing platform SaaS subscription revenue from tenant customer collections in integer paise. Excludes unverified/pending/failed payments and accurately reflects refund debits.
  - Platform Time-Series Analytics (`GET /api/v1/super-admin/analytics`) with date range validation (`startDate <= endDate`), category and tier filtering, daily revenue curves, and zero-safe empty dataset handling.
  - Business Directory & Governance Controls (`GET /api/v1/super-admin/businesses`, `GET /api/v1/super-admin/businesses/:tenantId`): Batch metrics enrichment and regex-sanitized search preventing ReDoS attacks. Non-destructive business suspension preserving all tenant records while enforcing `tenantStatusGuard`, instant reactivation, and manual subscription adjustments (`extendDays`, plan tiers) with audit logging.
  - Platform Audit Logs Retrieval (`GET /api/v1/super-admin/audit-logs`) with actorType/action/date filtering and in-memory credential redaction (`token`, `password`, `otp`, `secret`).
  - Administrative Session Revocation (`POST /api/v1/super-admin/auth/sessions/:sessionId/revoke`) immediately invalidating compromised sessions.
  - Operational Observability & Resilience: Liveness probe (`/health/live`), readiness probe (`/health/ready`), detailed system metrics (`/api/v1/super-admin/health/metrics`), graceful shutdown on `SIGTERM`/`SIGINT`, and process crash monitors (`unhandledRejection`, `uncaughtException`).
  - Dedicated database indexes on `TenantModel` (`{ createdAt: -1 }`, `{ status: 1, createdAt: -1 }`) and `AuditLogModel` (`{ actorType: 1, createdAt: -1 }`).

---

## Feature Extension: Centralized Notifications & Alerts System
- **Status**: `COMPLETED — VERIFIED`
- **Completed On**: 2026-12-14
- **Verification**:
  - Backend: Notification unit & integration suites (`tests/unit/notificationLogic.test.ts`, `tests/integration/notificationsLifecycle.test.ts`, plus full Vitest suite) + `npm run build` (`tsc`).
  - Frontend: `npm run test:unit` (`31/31`), `npx tsc --noEmit`, `npx eslint`, `npm run build`, and Playwright E2E suite (`25/25` specs passing, including `e2e/notifications.spec.ts` and `e2e/notifications-tenant-isolation.spec.ts`).
- **Key Modules Delivered**:
  - **Core Notification Models (`src/modules/notifications/`)**: `NotificationModel`, `NotificationPreferenceModel`, `NotificationDeliveryModel` with partial unique idempotency indexes, TTL retention cleanup, sensitive-metadata stripping, and safe internal `actionUrl` validation.
  - **Multi-Channel Dispatcher (`notification.channel.ts`, `notificationTemplate.ts`)**: In-App alerts, Email dispatch via existing `EmailService` with exponential backoff retries (`attempts/maxAttempts`), and future-ready `IWhatsAppProvider` adapter interface without fake delivery.
  - **Business Event Hooks**: Non-blocking, idempotent notifications triggered across Memberships, Payments/Razorpay & Refunds, Invoices, Attendance (manual, QR, and passwordless device scan), Customers (manual & public registration), Electricity & Sub-meters, Reviews & Feedback, and Super Admin governance (onboarding, suspension, reactivation).
  - **Distributed Reminder Scheduler (`NotificationReminderJob`)**: Integrated into `BackgroundScheduler` with `DistributedLock` for membership expiry warnings (7d/3d/1d/0d/expired), overdue invoices/electricity bills, >16h open attendance sessions, >48h unresolved feedback, trial/subscription warnings, and email retry queue processing.
  - **Isolation & Preferences**: Strict separation of `STAFF_USER`, `CUSTOMER`, and `SUPER_ADMIN` inboxes; RBAC enforcement on `TENANT_DEFAULT` business preferences (`routineAttendanceAlertsEnabled` toggle); critical/security alerts (`SECURITY`, `TENANT_SUSPENDED`, `SUBSCRIPTION_EXPIRED`, `PAYMENT_FAILED`, `REFUND_FAILED`) locked non-suppressible.
  - **Frontend Integration**: Live topbar bell badge + `Notification4` drawer, `/notifications` history page (tabs, category/priority/branch/search filters, pagination, mark read, dismiss), and `Settings → Notifications` preferences & owner email delivery retry panel.

## Feature Extension: Manual UPI Payment Collection & Verification System

- **Tenant & Branch UPI Configuration (`paymentMethod.model.ts`, `paymentMethod.service.ts`)**:
  - Supports business-wide default and branch-specific Manual UPI configurations with strict VPA validation (`upi.util.ts`), payee display name, instructions, active status, and `DYNAMIC` / `STATIC` / `BOTH` QR modes.
  - Generates standard NPCI `upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...` URIs directly from integer paise invoice balances without floating-point drift, alongside private static QR uploads.
- **Automated Payment Requests & Public Checkout (`/api/v1/payment-requests`, `/api/v1/public/payment/:token`)**:
  - Automatically generates cryptographically random 32-byte tokens stored only as SHA-256 `tokenHash` upon membership assignment/renewal/period billing, custom charge creation, and electricity invoice issuance (when active UPI config exists), and embeds payment links into `CustomerPaymentReminderJob` emails.
  - Mobile-first unauthenticated portal `/pay/[token]` presents exact payable invoice totals, QR code, Copy UPI ID, PhonePe/Google Pay/Paytm/BHIM deep links, step-by-step instructions, screenshot proof submission (`PNG`/`JPEG`/`WebP` up to 5MB), and rejection resubmission on the same active link.
- **Private Storage, Security & Staff Verification (`/api/v1/payment-proofs`)**:
  - Zero-dependency streaming multipart upload parser (`multipartImageParser.ts`) with magic-byte validation, randomized UUID keys inside `PRIVATE_STORAGE_DIR`, path-traversal protection, and short-lived HMAC-SHA256 signed media URLs (`Cross-Origin-Resource-Policy: cross-origin`).
  - Pending Verification queue (`Payments → Pending Verification` & `/payments/pending-verification`), zoomable proof inspection modal, atomic proof approval (`Approve` -> `PaymentService.recordManualPayment` ledger + receipt + partial/full invoice settlement), `Reject` with required reason, and `Under Review`, plus 4 dedicated transactional HTML email templates (`manualPaymentTemplates.ts`) and immutable audit logs.

