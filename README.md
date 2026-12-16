# MBackend — Multi-Tenant SaaS Platform

Production-grade, secure, multi-tenant backend foundation for membership and business operations facilities (Gyms, Fitness Centres, Hostels, PGs, Libraries, Study Halls, and Yoga Studios).

## PROJECT PHASE TRACKER

| Phase | Name | Status | Implementation | Tests | Last Updated |
|---|---|---|---|---|---|
| 1 | Foundation, Authentication, Authorization, Business Onboarding and SaaS Subscription Foundation | COMPLETED — VERIFIED | Recoverable onboarding, RBAC, multi-tenant session management, SaaS plans, distributed reminders | 38/38 tests passing (100%) | 2026-11-24 |
| 2 | Customer Management, Custom Registration Forms and Registration QR | COMPLETED — VERIFIED | Full customer profiles, dynamic form builder, versioned snapshots, QR tokens, public submission engine | 36/36 tests passing (100%) | 2026-11-24 |
| 3 | Memberships, Plans, Custom Charges, Billing Cycles and Invoice Engine | COMPLETED — AUDITED & VERIFIED | Configurable plans, custom charges, authoritative pricing, recurring billing engine, anchored calendar arithmetic, immutable invoice engine | 59/59 tests passing (133/133 cumulative 100%) | 2026-11-25 |
| 4 | QR Attendance, Location Verification, Check-in/Check-out and Attendance Logs | COMPLETED — AUDITED & VERIFIED | 32-byte hashed QR tokens, Haversine geofence verification, check-in/out state machine, live attendance & customer history | 51/51 tests passing (184/184 cumulative 100%) | 2026-11-26 |
| 5 | Reviews, Feedback Collection, Review QR and Google Business Integration | COMPLETED — AUDITED & VERIFIED | Hashed Review QRs, token rotation, strict anti-review gating Google integration, service recovery workflow, aggregation analytics | 53/53 tests passing (237/237 cumulative 100%) | 2026-11-26 |
| 6 | Customer Payments, Payment Integration, Reminders, Overdue and Defaulter Automation | COMPLETED — AUDITED & VERIFIED | Integer paise financial ledger, invoice settlement, Razorpay & mock gateway, sequential receipts (REC-YYYY-XXXXXX), raw HMAC webhooks, distributed reminders & defaulter tracking, electricity utility billing | 33/33 tests passing (270/270 cumulative 100%) | 2026-11-26 |
| 7 | Super Admin, Analytics, Reporting, Security Hardening and Production Readiness | COMPLETED — AUDITED & VERIFIED | Super Admin allowlist & OTP, strict privilege separation, cross-tenant dashboard, verified paise revenue, time-series analytics, business governance & suspension, sensitive field redaction, health probes & graceful signals | 23/23 tests passing (293/293 cumulative 100%) | 2026-11-27 |

---

## Core Architecture Highlights

- **Multi-Tenancy**: Logical tenant isolation via session resolution and strict database scoping. Cross-tenant access is blocked at the gateway level.
- **Passwordless Authentication**: 6-digit email OTP with peppered HMAC-SHA256 hashing, 5-minute expiry, 60s resend cooldown, and atomic consumption.
- **Session Security**: 15-minute access JWTs, rotating refresh tokens with reuse detection (revoking all sessions on compromise), and a strict 24-hour absolute session ceiling.
- **SaaS Pricing & Entitlements Engine**: Seeded commercial tiers (Starter ₹299, Growth ₹799, Business ₹1,099 stored in integer paise) with 30-day free trial activation, automated reminder jobs (7, 3, 1, 0 days), and subscription expiration gating.
- **Super Admin Platform Governance**: Dedicated administrative authentication for `workwithabhaythakur@gmail.com` with tenant suspension and reactivation capabilities.
- **Observability & Error Handling**: Health probes (`/health`, `/health/live`, `/health/ready`), structured logging, and stable API error codes.

---

## Quick Start

### 1. Installation
```bash
npm install
```

### 2. Environment Setup
Copy `.env.example` to `.env` and fill in your MongoDB and Gmail SMTP credentials:
```bash
cp .env.example .env
```

### 3. Run Automated Tests
```bash
npm test
```

### 4. Build & Seed Plans
```bash
npm run build
npm run seed
```

### 5. Start Development Server
```bash
npm run dev
```

---

## Phase 2 Highlights: Customer Management & Dynamic Registration System

- **Customer Directory**: Full profile modeling with auto-generated unique codes (`CUST-00001`), canonical phone/email deduplication per tenant, branch assignment, structured address & emergency contacts, and extensible `customFields`.
- **Predefined Industry Form Templates**: Turnkey templates for Gyms, PG/Hostels, Study Libraries, Yoga Studios, and General Facilities with dynamic field configurations.
- **Immutable Version Snapshots**: Form publishing generates immutable version snapshots (`RegistrationFormVersionModel`), ensuring ongoing registrations are never broken by draft updates.
- **Atomic Single-Active Form Constraint**: Guaranteed at database index level (partial unique index on `{ tenantId: 1 }` where `{ status: 'ACTIVE' }`) and transaction level with tenant serialization lock.
- **Registration QR & Rotation**: Cryptographically secure 64-character public tokens with zero internal database ID leakage and instant QR token rotation.
- **Public Registration Gateway**: Unauthenticated public submission portal with dynamic schema validation, tenant suspension / subscription expiry protection, idempotency key replay, email confirmations, and WhatsApp Click-to-Chat handoff URLs.

---

## Phase 4 Highlights: QR Attendance, Geolocation Verification & Check-in/Out Engine

- **Cryptographically Secure Attendance QR**: 32-byte crypto tokens, SHA-256 hashed storage, zero internal ID leakage, with atomic token rotation and single-active QR enforcement per branch.
- **Precision Geofencing (Haversine)**: Reusable distance formula ($R=6,371,000$m), branch-configured radius and maximum accuracy thresholds, coordinate bounds validation, and GPS spoofing mitigation.
- **Check-In/Check-Out State Machine**: Partial unique index on `{ tenantId: 1, customerId: 1, status: 1 }` where `status = 'OPEN'`, eliminating double-check-in race conditions; server-calculated session duration upon check-out.
- **Membership Policy Enforcement**: Tenant-configurable policy (`REQUIRE_ACTIVE_MEMBERSHIP` vs `ALLOW_ALL_CUSTOMERS`), verifying active/scheduled memberships and multi-branch applicability.
- **Real-Time Presence & Personal History**: Instant "currently inside" headcount with live duration calculation, customer personal history, and multi-dimensional staff reporting.
- **Audit-Logged Manual Operations**: Manual entry, manual close, time correction, and voiding with mandatory staff reason tracking and coordinate privacy redaction.

---

## Phase 6 Highlights: Customer Payments, Gateways, Reminders & Defaulter Automation

- **Integer Minor-Unit Ledger (Paise)**: Zero floating-point rounding errors across amounts, subtotals, taxes, discounts, balances, and utility units.
- **Invoice Settlement & Reconciliation**: Automatic status reconciliation (`ISSUED` -> `PARTIALLY_PAID` -> `PAID`) with outstanding balance recalculation and terminal `VOID` protection.
- **Atomic Sequential Receipts**: Per-tenant atomic sequence generator (`REC-YYYY-XXXXXX` and `PAY-YYYY-XXXXXX`) with immutable snapshots of tenant, customer, and payment state.
- **Payment Gateway Abstraction**: Extensible `IPaymentGatewayProvider` interface with server-side `RazorpayProvider` and deterministic `MockGatewayProvider`.
- **Raw Request Body Webhooks**: Webhook signatures verified against raw unparsed request buffer (`req.rawBody`) with HMAC-SHA256 and idempotency replay protection.
- **Multi-Instance Safe Reminders**: Distributed lock (`customer_payment_reminder_job`) combined with compound unique database claims on `{ tenantId, invoiceId, milestone }`.
- **Automated Defaulter Management**: 7-day overdue invoices auto-flag customers as defaulters with an auditable history timeline, and auto-resolve upon full debt clearance.
- **Electricity & Sub-Meter Utility Billing**: Full meter-reading lifecycle (`MeterReadingModel`), non-decreasing validation, paise calculation, and conversion to invoices.


---

## Phase 5 Highlights: Reviews, Customer Feedback, Review QR & Google Integration

- **Secure Review QR Subsystem**: High-entropy 32-byte crypto tokens with SHA-256 one-way hashing (`tokenHash`), instant rotation, deactivation, and zero leakage of raw secrets or staff IDs in public API responses.
- **Strict Anti-Review Gating Guarantee**: Unconditional equal Google review opportunity for all ratings (1, 2, 3, 4, 5 stars). Zero rating-based filtering, gating, or redirection of negative reviews away from Google, strictly upholding Google Business Profile guidelines and FTC truth-in-advertising principles.

---

## Phase 7 Highlights: Super Admin, Platform Analytics & Production Readiness

- **Super Admin Allowlist & OTP Auth**: Strictly restricted via environment variables (`SUPER_ADMIN_EMAILS`, `SUPER_ADMIN_EMAIL`), passwordless 6-digit OTP with HMAC-SHA256 peppering, single-use atomic consumption, and real-time allowlist revalidation on every privileged request.
- **Strict Role & Session Boundary**: Tenant tokens (even for owners whose email matches the allowlist) cannot access Super Admin governance endpoints. Only authentications minted through the Super Admin portal (`role: SUPER_ADMIN`, `platformRole: SUPER_ADMIN`, `tenantId: null`) can access platform routes.
- **Platform Dashboard & Verified Revenue Accounting**: Cross-tenant aggregate overview separating tenant customer collections from platform SaaS subscription revenue in integer paise. Excludes unverified/failed payments, computes net collections after refunds, and monitors live MongoDB ping latency.
- **Platform Analytics Engine**: Time-series aggregations with date range validation (`startDate <= endDate`), category and tier filtering, daily collection curves, and zero-safe handling for empty ranges.
- **Business Directory & Governance Controls**: Multi-attribute filtering, batch metrics resolution, and regex-sanitized search preventing ReDoS attacks. Non-destructive business suspension preserving all tenant records while enforcing `tenantStatusGuard`, instant reactivation, and manual subscription adjustments with audit logging.
- **Platform Audit Logs & Credential Redaction**: Paginated audit log retrieval with actorType/action/date filtering and in-memory redaction of sensitive credentials (`token`, `password`, `otp`, `secret`).
- **Operational Monitoring & Process Resilience**: Dual health probes (`/health/live` for process liveness, `/health/ready` for database readiness), platform metrics (`GET /api/v1/super-admin/health/metrics`), graceful shutdown on `SIGTERM`/`SIGINT`, and process error monitors (`unhandledRejection`, `uncaughtException`).
- **Full Platform Verification**: 100% test pass rate across 37 test files (293 / 293 automated tests passing) with clean TypeScript compilation (`0` errors).
- **Dynamic Public Landing Portal**: High-performance public landing page (`GET /api/v1/public/reviews/:token`) providing tenant/branch branding, custom greetings, and theme colors without revealing internal IDs.
- **Private Feedback & Service Recovery Lifecycle**: Multi-status workflow (`NEW`, `UNDER_REVIEW`, `CONTACTED`, `RESOLVED`, `CLOSED`) with resolution notes, staff tracking, and private internal notes (`ReviewInternalNoteModel`).
- **Review Analytics Aggregation Pipeline**: High-performance MongoDB facet pipeline computing average rating, 1-to-5 star distribution, volume trends, branch breakdowns, and service recovery resolution rates.
- **Multi-Industry Adaptability**: Fully generalized for Gyms, Fitness Clubs, PGs, Hostels, Libraries, Study Halls, Salons, and Wellness Centers.

---

## Centralized Notifications & Alerts System

- **Centralized Multi-Channel Engine**: Unified `NotificationService.trigger(...)` pipeline powering **In-App Notifications**, **Email Alerts** (reusing `EmailService` with `notificationTemplate` HTML/text templates and delivery tracking via `NotificationDeliveryModel`), and a future-ready **WhatsApp Channel Interface** (`IWhatsAppProvider` without fake delivery).
- **Comprehensive Business Event Coverage**: Automated non-blocking, idempotent triggers across Memberships (assigned, renewed, hold, reactivated, cancelled), Payments & Refunds (received, partial, verification failed, gateway failed, refunded), Invoices (generated, voided), Attendance (check-in, check-out, QR device scan, manual close, corrections), Customers (manual/QR registration, activation, archival), Electricity (reading recorded, invoice generated, corrected), Reviews & Feedback (ratings, high-priority negative alerts, status updates), and Platform/Super Admin governance (new tenant onboarding, suspension, reactivation).
- **Distributed Scheduler & Deduplication**: `NotificationReminderJob` runs inside `BackgroundScheduler` with `DistributedLock` and compound `idempotencyKey` unique indexes for membership expiries (7d, 3d, 1d, 0d, expired), overdue invoices/electricity bills, incomplete >16h attendance sessions, unresolved >48h feedback, trial/subscription expiry warnings, and automatic exponential-backoff email retries.
- **Role, Tenant, Branch & Security Controls**: Strict recipient scoping (`STAFF_USER`, `CUSTOMER`, and isolated `SUPER_ADMIN` platform inbox), RBAC enforcement for tenant-wide defaults (`routineAttendanceAlertsEnabled`), locked non-suppressible `SECURITY` and critical billing/suspension alerts, sensitive-field metadata redaction, and safe internal `actionUrl` open-redirect validation.

---

## Manual UPI Payment Collection & Verification System

- **Tenant & Branch UPI Configuration (`/api/v1/payment-methods`)**: Configure business-wide default and branch-specific UPI VPAs (`@okaxis`, `@ybl`, etc.), payee display names, dynamic NPCI `upi://pay` QR generation (`am` formatted from integer paise), or private static QR uploads (`PNG`/`JPEG`/`WebP`).
- **Automated Payment Requests (`/api/v1/payment-requests`)**: Automatically generates and emails secure SHA-256 hashed payment links on membership assignments/renewals, billing cycles, custom charges, and electricity invoices when an active UPI configuration exists, plus manual generation, resending, cancellation, and reminder embedding.
- **Public Customer Payment Portal (`/api/v1/public/payment/:token`)**: Token-validated mobile payment flow returning exact invoice balance, NPCI UPI deep link data, proof submission via streaming multipart upload with magic-byte validation (`5MB` max), and short-lived HMAC-SHA256 signed media previews.
- **Staff Verification Workflow (`/api/v1/payment-proofs`)**: Pending verification queue, screenshot inspection, `UNDER_REVIEW`, `APPROVE` (atomic claim triggering `PaymentService.recordManualPayment` ledger & receipt in integer paise, supporting partial payments), and `REJECT` with required reason while keeping the payment link open for resubmission.

---

## Documentation

Comprehensive architectural and implementation guides are available in the [`docs/`](file:///Users/abhhiolics/Desktop/mbackend/docs) directory:
- [Manual UPI Payment Collection & Verification Guide](file:///Users/abhhiolics/Desktop/mbackend/docs/MANUAL_UPI_PAYMENTS.md)

- [Phase 6 Final Audit Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_6_FINAL_AUDIT.md)
- [Phase 6 Completion Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_6_COMPLETION_REPORT.md)
- [Phase 5 Final Audit Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_5_FINAL_AUDIT.md)
- [Phase 5 Completion Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_5_COMPLETION_REPORT.md)
- [Phase 4 Final Audit Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_4_FINAL_AUDIT.md)
- [Phase 4 Completion Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_4_COMPLETION_REPORT.md)
- [Phase 3 Completion Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_3_COMPLETION_REPORT.md)
- [Phase 2 Completion Report](file:///Users/abhhiolics/Desktop/mbackend/docs/PHASE_2_COMPLETION_REPORT.md)
- [Project Phase History](file:///Users/abhhiolics/Desktop/mbackend/docs/PROJECT_PHASE_HISTORY.md)
- [System Architecture](file:///Users/abhhiolics/Desktop/mbackend/docs/architecture.md)
- [API Reference & Endpoints](file:///Users/abhhiolics/Desktop/mbackend/docs/api-reference.md)
- [Database Schema & Indexes](file:///Users/abhhiolics/Desktop/mbackend/docs/database-design.md)
- [Authentication & Security](file:///Users/abhhiolics/Desktop/mbackend/docs/authentication.md)
- [Production Deployment Guide](file:///Users/abhhiolics/Desktop/mbackend/docs/deployment.md)

