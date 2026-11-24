# System Architecture & Technical Specifications

## 1. High-Level Architecture Overview

MBackend is a production-grade, multi-tenant Software-as-a-Service (SaaS) backend designed specifically for membership and business operations facilities (gyms, fitness centres, hostels, PGs, libraries, study halls, and yoga studios).

The system follows a **modular, layered monolith architecture** that prioritizes domain isolation, absolute multi-tenant security boundaries, cryptographic authentication, and zero-downtime scalability.

```
                  ┌──────────────────────────────────────────────┐
                  │                 Client Apps                  │
                  │   (Next.js / React Web, Mobile App, Admin)   │
                  └──────────────────────┬───────────────────────┘
                                         │ HTTPS / Cookie / Bearer
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │          Express Application Gateway         │
                  ├──────────────────────────────────────────────┤
                  │  • Helmet Security Headers                   │
                  │  • CORS Allowlist Enforcement                │
                  │  • Global & Strict Rate Limiters             │
                  │  • Request ID Tracing (X-Request-Id)         │
                  │  • Cookie & JSON Body Parser                 │
                  │  • Structured Metrics Collector              │
                  └──────────────────────┬───────────────────────┘
                                         │
                                         ▼
                  ┌──────────────────────────────────────────────┐
                  │          Layered Middleware Security         │
                  ├──────────────────────────────────────────────┤
                  │  1. authenticate (JWT & 24h Session Check)   │
                  │  2. resolveTenant (Anti-Spoofing Scoping)    │
                  │  3. requireMembership (Active Staff Role)    │
                  │  4. tenantStatusGuard (Blocks Suspensions)   │
                  │  5. subscriptionGuard (Active/Trial Checks)  │
                  └──────────────────────┬───────────────────────┘
                                         │
                 ┌───────────────────────┴────────────────────────┐
                 ▼                                                ▼
     ┌───────────────────────┐                        ┌───────────────────────┐
     │    Business Domain    │                        │    Platform Domain    │
     ├───────────────────────┤                        ├───────────────────────┤
     │ • auth (Atomic / OTP) │                        │ • super-admin Auth    │
     │ • pending_reg (Buffer)│                        │ • tenant Suspension   │
     │ • tenants (Workspaces)│                        │ • strict Auditing     │
     │ • branches (Locations)│                        │ • health Observability│
     │ • subscriptions       │                        └───────────────────────┘
     │ • saas_plans          │
     └───────────┬───────────┘
                 │
                 ▼
  ┌─────────────────────────────┐         ┌─────────────────────────────┐
  │   External Integrations     │         │   Background Schedulers     │
  ├─────────────────────────────┤         ├─────────────────────────────┤
  │ • EmailService (Gmail/Zepto)│         │ • DistributedLock (Leases)  │
  │ • IPaymentGateway (Razorpay)│         │ • SubscriptionReminderJob   │
  │ • Redacted Provider Errors  │         │ • ReminderClaim (Outbox)    │
  └──────────────┬──────────────┘         │ • SessionCleanupJob         │
                 │                        └──────────────┬──────────────┘
                 │                                       │
                 ▼                                       ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │                      MongoDB Replica Cluster                        │
  │   Users | PendingReg | Tenants | TenantMemberships | Branches       │
  │   Sessions | SaasPlans | Subscriptions | Events | JobLocks | Claims  │
  │   AuditLogs (365d TTL) | EmailDeliveryLogs (90d TTL)                │
  └─────────────────────────────────────────────────────────────────────┘
```

---

## 2. Core Architectural Highlights

1. **Atomic & Recoverable Onboarding**:
   - Initial registration details are persisted upfront in `PendingRegistrationModel`.
   - Email verification accepts strictly `{ email, otp }`.
   - The OTP is consumed atomically, and all business records (`TenantModel`, `TenantMembershipModel`, `BranchModel`, `SaasSubscriptionModel`, and `SubscriptionEventModel`) are created inside an ACID MongoDB transaction.
   - If a database transaction fails, the OTP is preserved for safe retry, and a clear recoverable error is returned.

2. **Five Separated Security & Middleware Responsibilities**:
   - `authenticate`: Validates access JWT, verifies active session, and enforces 24-hour ceiling.
   - `resolveTenant`: Establishes authorized tenant from session and rejects client-side tenant parameter manipulation with 403 `CROSS_TENANT_ACCESS_DENIED`.
   - `requireMembership`: Verifies the user holds an active membership record in the database for that tenant.
   - `tenantStatusGuard`: Blocks suspended and archived businesses from operational access with 403 `TENANT_SUSPENDED`.
   - `subscriptionGuard`: Enforces active paid plan or free trial eligibility, blocking with 403 `SUBSCRIPTION_EXPIRED`.
   - Non-operational routes (such as `/context` and `/subscriptions/current`) remain accessible when suspended or expired so users can review status and renew.

3. **Multi-Instance Safe Reminders**:
   - Background jobs acquire an atomic lease via `DistributedLock`.
   - Milestone dispatches are gated by `ReminderClaimModel` with compound unique constraints (`{ subscriptionId: 1, periodEnd: 1, milestone: 1 }`).
   - Multiple concurrent server instances cannot double-send reminders.
   - Subscriptions that have already expired are skipped and never receive expiry-day reminders.

4. **Strict Production Environment Validation**:
   - Strict Zod `.superRefine()` guarantees that in production, all secrets are at least 32 characters, distinct, free of placeholder strings, cookies are explicitly secure, and no localhost URLs or development SMTP credentials can be used.

5. **Compliance Auditing & Error Sanitation**:
   - Super Admin actions enforce strict audit persistence: if writing to the audit log fails, the administrative action aborts.
   - Raw MongoDB duplicate keys and CastError values are stripped in production to prevent leaking database schemas.
   - 365-day and 90-day retention policies are enforced via TTL indexes.
