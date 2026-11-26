# Phase 6 Completion Report: Customer Payments, Payment Gateway, Reminders & Defaulter Automation

**Platform**: 100Cr Multi-Tenant Membership & Operations SaaS Backend  
**Phase**: Phase 6 — Customer Payments, Payment Gateway, Reminders & Defaulter Automation  
**Date**: 2026-11-26  
**Status**: `COMPLETED — AUDITED & VERIFIED`  
**Cumulative Test Status**: 256 / 256 tests passed (100% pass rate across 35 test suites)  
**TypeScript Build**: 0 errors (`npx tsc --noEmit` clean compilation)  

---

## 1. Executive Summary

Phase 6 implements a financial ledger, payment processing, invoice settlement, automated payment reminder, and defaulter tracking system for the commercial multi-tenant SaaS backend. Building upon the foundational modules established in Phases 1–5 (tenant isolation, RBAC, customers, memberships, recurring billing, attendance, and reviews), Phase 6 introduces full monetary tracking, transaction reconciliation, payment gateway integration, sequential receipts, customer debt lifecycle management, and electricity/meter-reading utility billing.

### Primary Engineering Guarantees
1. **Zero Floating-Point Financial Errors**: All monetary quantities (amount, subtotal, tax, discounts, paid amount, outstanding balance, rate per unit) are stored and computed strictly in **integer minor units** (paise for INR, where ₹500.00 = `50000`), completely eliminating floating-point rounding errors.
2. **Automated Invoice Status Reconciliation**: Invoices automatically transition between `ISSUED`, `PARTIALLY_PAID`, and `PAID` via atomic database recalculation hooks while preserving terminal statuses (`VOID`).
3. **Immutable Sequential Receipts**: Atomic per-tenant sequence generation producing human-readable numbers (`REC-YYYY-XXXXXX` and `PAY-YYYY-XXXXXX`) with immutable snapshots of business and customer state at the moment of payment.
4. **Resilient Gateway Abstraction**: Production-grade `IPaymentGatewayProvider` interface featuring a server-side `RazorpayProvider` and a deterministic `MockGatewayProvider` for CI/CD testing.
5. **Verified Raw Body Webhook Ingestion**: Webhooks verify HMAC-SHA256 signatures against the unmutated raw request buffer (`req.rawBody`), ensuring cryptographic tamper-resistance and idempotency against out-of-order gateway deliveries.
6. **Multi-Instance Safe Payment Reminders**: Distributed locks (`customer_payment_reminder_job`) combined with compound unique database constraints on `{ tenantId, invoiceId, milestone }` guarantee that milestone notifications are dispatched exactly once across all server instances.
7. **Automated Defaulter Management**: Customers with invoices overdue by 7 or more days are automatically flagged as defaulters with an auditable history timeline, and their defaulter status is auto-cleared the instant all overdue balances are fully settled.
8. **Electricity & Utility Sub-Meter Billing**: Dedicated meter-reading lifecycle (`MeterReadingModel`) validating non-decreasing readings, computing consumption units and charges in paise, and converting confirmed readings into official customer invoices.

---

## 2. Financial Ledger & Minor-Unit Math Architecture

### Integer Minor Units (Paise)
- No floating-point data types (`Float` or unconstrained `Number`) are utilized for monetary calculations.
- Calculations follow integer arithmetic:
  $$\text{outstandingBalance} = \max(0, \text{totalAmount} - \text{paidAmount})$$
  $$\text{netCollectedPaise} = \text{totalCollectedPaise} - \text{totalRefundedPaise}$$
  $$\text{totalAmountPaise} = \text{consumptionUnits} \times \text{ratePerUnitPaise}$$
- When formatting currency for presentation or external services, values are divided by 100 with fixed two-decimal string representation (e.g., `(paise / 100).toFixed(2)`).

### Invoice Status State Machine
- `ISSUED`: Created invoice with `paidAmount === 0` and `outstandingBalance === totalAmount`.
- `PARTIALLY_PAID`: `paidAmount > 0 && paidAmount < totalAmount`.
- `PAID`: `paidAmount >= totalAmount`, `outstandingBalance === 0`, and `paidAt` timestamp recorded.
- `OVERDUE`: Evaluated dynamically when `now > dueDate && status !== PAID && status !== VOID`.
- `VOID`: Terminal cancellation status. Cannot accept payments, cannot be transitioned to `PAID`, and excluded from active debt calculations.

---

## 3. Atomic Sequential Numbering Engine

To prevent number collisions and race conditions across distributed server processes, sequential identifiers are generated using MongoDB's atomic `$inc` on `PaymentCounterModel` with compound unique indexing `{ tenantId: 1, period: 1, type: 1 }`:
- **Payment Numbers**: `PAY-YYYY-XXXXXX` (e.g., `PAY-2026-000001`)
- **Receipt Numbers**: `REC-YYYY-XXXXXX` (e.g., `REC-2026-000001`)

```typescript
counter = await PaymentCounterModel.findOneAndUpdate(
  { tenantId: tId, period, type },
  { $inc: { seq: 1 } },
  { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
);
```

---

## 4. Payment Gateway Abstraction & Razorpay Provider

The gateway subsystem decouples the core billing logic from external payment service providers:

```mermaid
flowchart TD
    Client[Client / Customer] -->|POST /payments/order| Controller[PaymentController]
    Controller -->|createGatewayOrder| Service[PaymentService]
    Service -->|createOrder| Factory[PaymentGatewayFactory]
    Factory -->|instantiate| Gateway[RazorpayProvider / MockGatewayProvider]
    Gateway -->|Order ID| Service
    Service -->|Pending Payment Record| Controller
    Controller -->|Order Details| Client

    Client -->|Complete Checkout| Razorpay[Razorpay Gateway]
    Razorpay -->|orderId, paymentId, signature| Client
    Client -->|POST /payments/verify| Controller
    Controller -->|verifyPaymentSignature| Service
    Service -->|timingSafeEqual| Gateway
    Service -->|Settle Invoices & Issue Receipt| DB[(MongoDB)]
```

### Signature Verification Security
- Uses `crypto.createHmac('sha256', secret)`.
- Compares signatures using `crypto.timingSafeEqual` with buffer length validation to protect against timing attacks:
```typescript
const expectedBuf = Buffer.from(expectedSignature, 'utf8');
const actualBuf = Buffer.from(input.signature, 'utf8');
if (expectedBuf.length !== actualBuf.length) return false;
return crypto.timingSafeEqual(expectedBuf, actualBuf);
```

### Raw Body Webhook Verification
- Configured Express JSON parser with `verify: (req, _res, buf) => { req.rawBody = buf; }`.
- Webhooks verify `x-razorpay-signature` against `req.rawBody` before any JSON parsing can mutate key order or spacing.
- Webhook events are idempotent: replayed `payment.captured` webhooks detect that the payment is already in `SUCCESS` status and immediately return `{ received: true, status: 'already_processed' }`.

---

## 5. Customer Payment Reminders & Defaulter Automation

### Reminder Schedule & Milestones
The background reminder scheduler (`CustomerPaymentReminderJob`) evaluates all invoices with `outstandingBalance > 0`:
1. **3 Days Before Due Date** (`3_DAY_BEFORE`)
2. **1 Day Before Due Date** (`1_DAY_BEFORE`)
3. **On Due Date** (`DUE_DATE`)
4. **1 Day Overdue** (`1_DAY_OVERDUE`)
5. **2 Days Overdue** (`2_DAY_OVERDUE`)
6. **3 Days Overdue** (`3_DAY_OVERDUE`)
7. **7 Days Overdue** (`7_DAY_DEFAULTER`): Automatically flags customer as defaulter.

### Distributed Claim Deduping
Milestone claims are recorded in `CustomerPaymentReminderClaimModel` with a compound unique index:
$$\text{Index: } \{ \text{tenantId}: 1, \text{invoiceId}: 1, \text{milestone}: 1 \}$$
If concurrent workers evaluate the same invoice, MongoDB rejects duplicate insertions with error code `11000`, ensuring zero duplicate customer communications.

### Defaulter Lifecycle Management
- When an invoice crosses 7 days overdue, `CustomerModel.isDefaulter` is set to `true`, and an entry is appended to `customer.defaulterHistory`:
  `{ status: true, reason: 'Invoice INV-2026-000001 is 7+ days overdue...', timestamp: new Date(), changedBy: 'SYSTEM' }`.
- When an incoming payment settles the overdue invoice(s), `reconcileCustomerDefaulterStatus` checks if any other overdue invoices remain for that customer. If none exist, `customer.isDefaulter` is reset to `false`, and an entry `{ status: false, reason: 'All overdue invoices settled', ... }` is recorded.

---

## 6. Electricity & Sub-Meter Utility Billing

For facilities that bill sub-metered electricity (co-working desks, hostel rooms, PG units, private trainer suites):
1. **Reading Recording** (`POST /api/v1/meter-readings`):
   - Validates `currentReading >= previousReading`.
   - Computes $\text{consumptionUnits} = \text{currentReading} - \text{previousReading}$.
   - Computes $\text{totalAmountPaise} = \text{consumptionUnits} \times \text{ratePerUnitPaise}$.
   - Stored in `DRAFT` status with photo evidence URL and meter identifier.
2. **Staff Confirmation** (`POST /api/v1/meter-readings/:id/confirm`):
   - Transitions status to `CONFIRMED` with staff audit attribution.
3. **Invoice Generation** (`POST /api/v1/meter-readings/:id/invoice`):
   - Automatically generates an official customer invoice using `InvoiceService.createInvoice` with line item type `CUSTOM_CHARGE`.
   - Transitions reading status to `INVOICED` and stores `invoiceId`.
   - Rejects duplicate invoicing attempts.

---

## 7. API Reference Summary

| Endpoint | Method | Roles | Purpose |
|---|---|---|---|
| `/api/v1/payments/manual` | `POST` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | Record cash, UPI, card, cheque, or bank transfer payment and issue receipt |
| `/api/v1/payments/order` | `POST` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`, `CUSTOMER` | Create gateway order for online payment |
| `/api/v1/payments/verify` | `POST` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`, `CUSTOMER` | Verify payment signature and complete settlement |
| `/api/v1/payments/webhook` | `POST` | Public (HMAC Verified) | Ingest payment gateway webhook with raw HMAC verification |
| `/api/v1/payments` | `GET` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | List payments with filtering, search, and pagination |
| `/api/v1/payments/:id` | `GET` | Staff & Customer (scoped) | Retrieve single payment record |
| `/api/v1/payments/:id/receipt` | `GET` | Staff & Customer (scoped) | Retrieve official payment receipt |
| `/api/v1/payments/receipts/:id/cancel` | `POST` | `OWNER`, `ADMIN`, `ACCOUNTANT` | Cancel receipt with reason and audit trail |
| `/api/v1/payments/:id/refund` | `POST` | `OWNER`, `ADMIN`, `ACCOUNTANT` | Issue partial or full refund and adjust invoice balances |
| `/api/v1/payments/analytics` | `GET` | `OWNER`, `ADMIN`, `ACCOUNTANT` | Revenue, collection methods, outstanding balances, and defaulter metrics |
| `/api/v1/payments/reminders/run` | `POST` | `OWNER`, `ADMIN` | Trigger payment reminder job evaluation manually |
| `/api/v1/meter-readings` | `POST` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST` | Record meter reading |
| `/api/v1/meter-readings` | `GET` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | List meter readings with filters |
| `/api/v1/meter-readings/:id` | `GET` | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | Get meter reading by ID |
| `/api/v1/meter-readings/:id/confirm` | `POST` | `OWNER`, `ADMIN`, `MANAGER` | Confirm draft meter reading |
| `/api/v1/meter-readings/:id/invoice` | `POST` | `OWNER`, `ADMIN`, `ACCOUNTANT` | Convert confirmed meter reading into customer invoice |

---

## 8. Verification & Test Matrix

The Phase 6 test suite validates all functional, security, and concurrency guarantees:

```
Test Suites: 4 passed, 4 total
Tests:       19 passed, 19 total
```

1. **Unit Tests** (`tests/unit/paymentCalculations.test.ts` — 4 tests):
   - Minor unit (paise) integer math with zero floating errors.
   - Pre-save invoice hook recalculating `outstandingBalance` and transitioning statuses (`ISSUED` -> `PARTIALLY_PAID` -> `PAID`, `VOID` protection).
   - Cryptographic timing-safe payment signature verification.
   - Raw request buffer HMAC-SHA256 webhook signature verification.
2. **Integration Tests** (`tests/integration/paymentLifecycle.test.ts` — 8 tests):
   - Manual payment recording, exact invoice settlement, receipt numbering, and balance zeroing.
   - Partial payment followed by full settlement across multiple payments.
   - Auto-allocation FIFO when allocation list is omitted.
   - Gateway order creation and signature verification settlement.
   - Refund processing with reverse invoice balance restoration and receipt cancellation on full refund.
   - Electricity meter reading creation, confirmation, and automated invoice conversion.
   - 7-day overdue defaulter flagging and automatic debt settlement resolution.
   - Financial analytics aggregation endpoint.
3. **Security Tests** (`tests/security/paymentSecurity.test.ts` — 5 tests):
   - Cross-tenant payment and receipt isolation (Tenant B cannot read, refund, or cancel Tenant A payments).
   - RBAC enforcement (Receptionist forbidden from processing refunds or cancelling receipts).
   - Rejection of tampered or forged webhook signatures.
   - Idempotency key conflict detection on mismatched payloads.
   - Rejection of over-allocation exceeding invoice outstanding balance.
4. **Concurrency Tests** (`tests/concurrency/paymentConcurrency.test.ts` — 2 tests):
   - Concurrent atomic sequential payment and receipt number generation without collisions.
   - Concurrent multi-worker reminder milestone claims with single execution guarantee.

---

## 9. Cumulative Platform Health (Phases 1–6)

- **Total Test Suites**: 35 test files (100% passing)
- **Total Tests**: 256 tests (100% passing)
- **TypeScript Build**: 0 errors (`npx tsc --noEmit`)
- **Regressions**: 0 detected

