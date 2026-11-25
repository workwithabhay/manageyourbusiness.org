# Phase 2 Completion Report: Customer Management, Custom Registration Forms & Registration QR System

**Author**: Principal Software Architect & Senior Backend Lead  
**Date**: November 24, 2026  
**Phase**: Phase 2 — Customer Management, Custom Registration Forms & Registration QR System  
**Status**: `COMPLETED — VERIFIED`  
**Automated Verification**: **74/74 tests passing (100%)** across 16 test files (Phase 1: 38/38, Phase 2: 36/36)

---

## Executive Summary

Phase 2 successfully expands the multi-tenant SaaS foundation delivered in Phase 1 into a customer-facing operations platform. The implementation delivers an enterprise-grade customer directory, an industry-tailored dynamic registration form builder with immutable schema versioning, a cryptographically secure QR system, and a public, rate-limited registration portal with tenant isolation, duplicate detection, email confirmations, and WhatsApp Click-to-Chat customer handoffs.

All architectural rules established in Phase 1 were strictly preserved: modular monolith structure, layered middleware security, multi-tenant database scoping, and replica set transaction atomicity.

---

## Architectural & Feature Deliverables

### 1. Customer Management Engine (`src/modules/customers/`)
- **Full Customer Schema**:
  - Auto-generated, human-readable unique customer codes per tenant (`CUST-00001`).
  - Structured personal identity: `firstName`, `lastName`, `fullName`, `email`, `phone`, `countryCallingCode`, `gender`, `dateOfBirth`.
  - Canonical normalized phone (`CryptoUtil.normalizePhone`) and email (`CryptoUtil.normalizeEmail`) fields ensuring format-invariant indexing and lookup.
  - Multi-part address (`street`, `city`, `state`, `postalCode`, `country`) and emergency contact (`name`, `phone`, `relation`).
  - Dynamic `customFields` dictionary storing industry-specific field responses without altering schema definitions.
  - State machine with lifecycle statuses: `ACTIVE`, `INACTIVE`, and `ARCHIVED`.
  - Source tracking: `MANUAL` (dashboard staff creation) or `PUBLIC_QR` (walk-in / QR submission).
- **Tenant & Branch Scoping**:
  - Every customer query and mutation is strictly filtered by `tenantId`.
  - Branch validation verifies that any assigned `branchId` belongs to the authenticated tenant.
- **Server-Side Pagination & Filtering**:
  - High-performance paginated queries with `page`, `limit` (max 100), `search` (multi-field regex on name, customer code, phone, email), `status`, `branchId`, `source`, `sortBy`, and `sortOrder`.
- **Safe Partial Updates**:
  - Guarded against tampering: `tenantId`, `customerCode`, `registrationSource`, `createdBy`, and `createdAt` cannot be altered.
  - Phone and email changes trigger tenant-scoped uniqueness re-checks.

### 2. Custom Registration Form Builder (`src/modules/forms/`)
- **Predefined Industry Templates**:
  - `GYM`: Includes fitness goals, blood group, preferred workout slot, medical history.
  - `PG_HOSTEL`: Includes room sharing preferences, workplace/college, guardian contact, vehicle number.
  - `LIBRARY`: Includes exam/study targets, shift preferences (Full Day, Morning, Evening, Night), desk type.
  - `YOGA`: Includes experience level, batch preferences, health notes.
  - `GENERAL`: Minimal template for general membership facilities.
  - `CUSTOM`: Blank canvas for tailor-made onboarding forms.
- **Dynamic Field System**:
  - Supported field types: `TEXT`, `TEXTAREA`, `NUMBER`, `EMAIL`, `PHONE`, `DATE`, `SELECT`, `MULTI_SELECT`, `CHECKBOX`, `RADIO`, `FILE_PLACEHOLDER`.
  - Validation rules: `min`, `max`, `pattern` (regex), `minDate`, `maxDate`.
  - Protected system fields: Core customer identity attributes (`firstName`, `phone`, etc.) are recognized and mapped to primary document fields, while arbitrary attributes flow to `customFields`.
- **Immutable Version Snapshots (`RegistrationFormVersionModel`)**:
  - Publishing creates a permanent, immutable version snapshot document.
  - Form edits remain in draft mode until explicitly published, preventing breaking changes to ongoing registrations.
- **Atomic Single-Active-Form Constraint**:
  - Guaranteed at both the database schema level (partial unique index on `{ tenantId: 1 }` where `{ status: 'ACTIVE' }`) and the business layer (MongoDB replica set transaction with tenant document write lock).
  - Activating a form automatically and atomically deactivates any previously active form for that tenant.

### 3. Registration QR Code System (`src/modules/forms/qr.service.ts`)
- **Cryptographically Secure Tokens**:
  - 32-byte (64-character hex) random tokens generated via Node.js `crypto.randomBytes`.
  - Zero internal database IDs, slugs, or sensitive tenant information exposed in QR URLs.
- **Public URL Generation**:
  - Generates frontend link: `${env.FRONTEND_URL}/register/${publicToken}`.
- **Token Rotation**:
  - Dedicated endpoint `POST /api/v1/registration-qr/rotate`.
  - Instantly invalidates the active QR code and assigns a new unpredictable token, auditing the event.

### 4. Public Customer Registration Portal (`src/modules/public/`)
- **Unauthenticated Schema Retrieval**:
  - `GET /api/v1/public/registration/:token`: Resolves active form, tenant, and active published version.
  - Sanitizes response: strips internal DB IDs, internal user references, and staff info.
- **Strict Server-Side Validation**:
  - Validates submitted payloads dynamically against the exact published version snapshot:
    - Required field enforcement.
    - Type checking (numeric ranges, string lengths, regex patterns, email/phone format).
    - Select/Radio option membership enforcement.
- **Tenant-Scoped Duplicate Detection**:
  - Validates that normalized phone and email do not already exist among active/inactive customers of that tenant.
- **Idempotency Protection**:
  - Accepts optional `idempotencyKey`.
  - Duplicate submissions with the same key safely replay the confirmed customer response (`isIdempotentReplay: true`, HTTP 200) without creating duplicate records.
- **Gateway Security Guards**:
  - Suspended tenant guard: returns 403 `TENANT_SUSPENDED`.
  - Expired subscription guard: returns 403 `SUBSCRIPTION_EXPIRED`.
  - Spam rate limiter: dedicated `publicRegistrationRateLimiter` restricts public submissions per IP.
- **Confirmation Email & WhatsApp Handoff**:
  - Dispatches customized confirmation email via `EmailService` and template `renderCustomerRegistrationEmail`.
  - Generates WhatsApp Click-to-Chat URL (`https://wa.me/91<phone>?text=<encoded_msg>`) for seamless direct customer messaging without false delivery claims.

---

## API Endpoints Added in Phase 2

| Method | Endpoint | Access / Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/customers` | Authenticated (Staff) | List customers with server-side pagination, filters & search |
| `GET` | `/api/v1/customers/:id` | Authenticated (Staff) | Get single customer detail by ID |
| `POST` | `/api/v1/customers` | Authenticated (Staff) | Manually create new customer record |
| `PUT` | `/api/v1/customers/:id` | Authenticated (Staff) | Safe partial update of customer profile |
| `PATCH` | `/api/v1/customers/:id/status` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Transition customer status (`ACTIVE` / `INACTIVE`) |
| `DELETE` | `/api/v1/customers/:id` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Soft-delete / archive customer |
| `GET` | `/api/v1/registration-forms` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | List all registration forms for business |
| `GET` | `/api/v1/registration-forms/active` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Get currently active form with published version |
| `GET` | `/api/v1/registration-forms/:id` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Get form by ID |
| `POST` | `/api/v1/registration-forms` | Authenticated (`OWNER`, `ADMIN`) | Create new draft form from template or scratch |
| `PUT` | `/api/v1/registration-forms/:id` | Authenticated (`OWNER`, `ADMIN`) | Update draft form configuration and fields |
| `POST` | `/api/v1/registration-forms/:id/publish` | Authenticated (`OWNER`, `ADMIN`) | Publish new immutable version snapshot |
| `POST` | `/api/v1/registration-forms/:id/activate` | Authenticated (`OWNER`, `ADMIN`) | Atomically activate form (deactivates others) |
| `POST` | `/api/v1/registration-forms/:id/deactivate` | Authenticated (`OWNER`, `ADMIN`) | Deactivate form |
| `DELETE` | `/api/v1/registration-forms/:id` | Authenticated (`OWNER`, `ADMIN`) | Archive form |
| `GET` | `/api/v1/registration-forms/:id/versions` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Get form version snapshot history |
| `GET` | `/api/v1/registration-forms/:id/versions/:v` | Authenticated (`OWNER`, `ADMIN`, `MANAGER`) | Get specific version snapshot |
| `GET` | `/api/v1/registration-qr` | Authenticated (Staff) | Get active QR code metadata and public link |
| `POST` | `/api/v1/registration-qr/rotate` | Authenticated (`OWNER`, `ADMIN`) | Invalidate old public token and generate fresh QR |
| `GET` | `/api/v1/public/registration/:token` | Public (Rate-Limited) | Get sanitized form schema for public registration |
| `POST` | `/api/v1/public/registration/:token/submit` | Public (Rate-Limited) | Submit customer registration with dynamic data |

---

## Database Models & Collections Added

1. **`CustomerModel` (`customers`)**:
   - Compound unique index: `{ tenantId: 1, customerCode: 1 }`
   - Scoping indexes: `{ tenantId: 1, createdAt: -1 }`, `{ tenantId: 1, status: 1, createdAt: -1 }`, `{ tenantId: 1, branchId: 1 }`
   - Deduplication indexes: `{ tenantId: 1, normalizedPhone: 1 }`, `{ tenantId: 1, normalizedEmail: 1 }` (sparse)
2. **`RegistrationFormModel` (`registrationforms`)**:
   - Token index: `{ publicToken: 1 }` (unique, sparse)
   - Single-active constraint: `{ tenantId: 1 }` (unique, partial where `{ status: 'ACTIVE' }`)
   - Scoping index: `{ tenantId: 1, status: 1 }`
3. **`RegistrationFormVersionModel` (`registrationformversions`)**:
   - Immutable snapshot index: `{ tenantId: 1, formId: 1, version: 1 }` (unique)
4. **`RegistrationSubmissionModel` (`registrationsubmissions`)**:
   - Idempotency index: `{ tenantId: 1, idempotencyKey: 1 }` (unique, sparse)
   - Customer lookup index: `{ tenantId: 1, customerId: 1 }`

---

## Automated Verification & Test Results

The test suite executed with real MongoDB replica set instances (via `MongoMemoryReplSet`):

```
 Test Files  16 passed (16)
      Tests  74 passed (74)
   Start at  17:36:56
   Duration  38.77s (tests 92%, setup 5%, import 2%)
```

### Breakdown of Test Execution:
1. `tests/unit/formBuilder.test.ts` (5 tests): All templates validated, select/radio options checked, key regex, phone normalization, public token randomness.
2. `tests/integration/formLifecycle.test.ts` (7 tests): Draft creation, field modification, version 1 publishing, version 2 publishing, activation, atomic deactivation of previous active form, archival.
3. `tests/integration/customerCrud.test.ts` (8 tests): Manual creation, duplicate phone rejection (409), duplicate email rejection (409), pagination & search, getById, safe partial update, status toggle, archive exclusion.
4. `tests/integration/publicRegistrationFlow.test.ts` (6 tests): QR retrieval, public schema loading, submission with custom fields, idempotency replay, dynamic validation errors, QR token rotation.
5. `tests/security/customerAndFormSecurity.test.ts` (7 tests): Cross-tenant customer isolation, cross-tenant form tampering prevention, receptionist RBAC restrictions (no archival, no form creation, no QR rotation), suspended tenant public gateway block (403), expired subscription public gateway block (403).
6. `tests/concurrency/formAndCustomerConcurrency.test.ts` (3 tests): Simultaneous form activation preserving single-active-form invariant, simultaneous duplicate phone creation producing 1 success + 1 conflict, simultaneous idempotent public submissions producing exactly 1 customer.
7. Phase 1 Regression Suites (38 tests across 10 files): 100% passing without regressions.

---

## Phase Sign-Off & Handover to Phase 3

Phase 2 acceptance criteria are completely fulfilled and verified. The codebase is prepared for **Phase 3 — Memberships, Plans, Custom Charges, Billing Cycles and Invoice Engine**, where created customers will be enrolled into recurring membership plans and issued itemized invoices.

