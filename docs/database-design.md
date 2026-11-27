# Database Schema & Indexing Design

## 1. Schema Specifications

The MongoDB database utilizes 14 specialized collections engineered for high concurrency, zero data corruption, distributed clustering, and multi-tenant isolation.

### `users`
Represents verified and pending identities across the platform.
```typescript
{
  _id: ObjectId,
  name: string,
  email: string,           // Unique, lowercase, trimmed
  phone?: string,
  isEmailVerified: boolean, // default: false
  platformRole?: 'SUPER_ADMIN' | null,
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED',
  lastLoginAt?: Date,
  createdAt: Date,
  updatedAt: Date
}
```

### `pending_registrations`
Buffers validated onboarding details during registration until email verification.
```typescript
{
  _id: ObjectId,
  email: string,           // Unique, lowercase, trimmed
  name: string,
  phone?: string,
  businessName: string,
  businessCategory: 'Gym & Fitness' | 'PG' | 'Hostel' | 'Library' | 'Yoga' | 'Other',
  address: { street?: string, city: string, state: string, pinCode: string, country: string, timezone: string },
  description?: string,
  expiresAt: Date,         // TTL index cleans up abandoned attempts after 24h
  createdAt: Date,
  updatedAt: Date
}
```

### `tenants`
Independent business organizations (Gym, PG, Hostel, Library, etc.).
```typescript
{
  _id: ObjectId,
  name: string,
  slug: string,            // Unique URL slug
  category: 'Gym & Fitness' | 'PG' | 'Hostel' | 'Library' | 'Yoga' | 'Other',
  ownerUserId: ObjectId,   // ref: 'User'
  status: 'ACTIVE' | 'SUSPENDED' | 'ARCHIVED',
  suspension: {
    isSuspended: boolean,
    reason?: string,
    suspendedAt?: Date,
    suspendedBy?: ObjectId,
    reactivatedAt?: Date
  },
  address: {
    street?: string,
    city: string,
    state: string,
    pinCode: string,
    country: string,
    timezone: string
  },
  logoUrl?: string,
  description?: string,
  createdAt: Date,
  updatedAt: Date
}
```

### `tenant_memberships`
Role assignments linking users to businesses.
```typescript
{
  _id: ObjectId,
  userId: ObjectId,        // ref: 'User'
  tenantId: ObjectId,      // ref: 'Tenant'
  role: 'OWNER' | 'ADMIN' | 'MANAGER' | 'RECEPTIONIST' | 'TRAINER' | 'ACCOUNTANT',
  status: 'ACTIVE' | 'INVITED' | 'SUSPENDED',
  joinedAt: Date,
  createdAt: Date,
  updatedAt: Date
}
```

### `branches`
Physical business locations belonging to a tenant.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,      // ref: 'Tenant'
  name: string,            // e.g. "Main Branch"
  isDefault: boolean,
  address?: { street?: string, city?: string, state?: string, pinCode?: string, country?: string },
  status: 'ACTIVE' | 'INACTIVE',
  createdAt: Date,
  updatedAt: Date
}
```

### `otp_verifications`
Short-lived email OTP verification records. Plaintext OTPs are NEVER saved.
```typescript
{
  _id: ObjectId,
  email: string,
  otpHash: string,         // HMAC-SHA256 with server pepper
  purpose: 'REGISTRATION' | 'LOGIN' | 'SUPER_ADMIN_LOGIN',
  expiresAt: Date,         // 5 minutes from issuance
  resendCooldownUntil: Date, // 60 seconds from issuance
  attempts: number,        // max 5 attempts
  isUsed: boolean,
  usedAt?: Date,
  ipAddress?: string,
  userAgent?: string,
  createdAt: Date,
  updatedAt: Date
}
```

### `sessions`
Authentication sessions bounded by a strict 24-hour absolute ceiling.
```typescript
{
  _id: ObjectId,
  userId: ObjectId,
  tenantId?: ObjectId | null,
  refreshTokenHash: string,      // SHA-256 hash of active refresh token
  previousTokenHashes: string[], // Hashes of rotated tokens for reuse detection
  expiresAt: Date,               // Absolute 24h lifetime
  isRevoked: boolean,
  revokedAt?: Date,
  revocationReason?: string,
  userAgent?: string,
  ipAddress?: string,
  lastActiveAt: Date,
  createdAt: Date,
  updatedAt: Date
}
```

### `saas_plans`
Seeded commercial tiers. Monetary amounts are stored in integer paise.
```typescript
{
  _id: ObjectId,
  planId: 'starter' | 'growth' | 'business',
  name: string,
  description: string,
  amountPaise: number,     // 29900, 79900, 109900 (paise)
  currency: 'INR',
  durationDays: number,    // 30, 90, 120
  features: string[],
  entitlements: { maxMembers?: number, maxBranches?: number, customBranding?: boolean, analyticsAccess?: boolean, prioritySupport?: boolean },
  isActive: boolean,
  displayOrder: number,
  createdAt: Date,
  updatedAt: Date
}
```

### `saas_subscriptions`
Active tenant subscription state machine.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,      // ref: 'Tenant'
  planId: string,
  planType: 'TRIAL' | 'PAID',
  status: 'TRIAL' | 'ACTIVE' | 'PAYMENT_PENDING' | 'PAST_DUE' | 'EXPIRED' | 'CANCELLED' | 'SUSPENDED',
  startDate: Date,
  endDate: Date,
  trialEndsAt?: Date,
  currentPeriodStart: Date,
  currentPeriodEnd: Date,
  autoRenew: boolean,
  remindersSent: string[], // ['7_DAY', '3_DAY', '1_DAY', '0_DAY']
  createdAt: Date,
  updatedAt: Date
}
```

### `job_locks`
Distributed mutual exclusion locks for background workers across server clusters.
```typescript
{
  _id: ObjectId,
  name: string,            // Unique lock name
  lockedUntil: Date,
  lockedBy: string,
  lastAcquiredAt: Date
}
```

### `reminder_claims`
Durable outbox claim records ensuring multi-instance safe notification dispatches.
```typescript
{
  _id: ObjectId,
  subscriptionId: ObjectId,
  tenantId: ObjectId,
  periodEnd: Date,
  milestone: '7_DAY' | '3_DAY' | '1_DAY' | '0_DAY',
  status: 'CLAIMED' | 'SENT' | 'FAILED',
  claimedAt: Date,
  sentAt?: Date,
  error?: string
}
```

### `audit_logs`
Tamper-resistant audit trail with a 365-day retention policy.
```typescript
{
  _id: ObjectId,
  actorId?: ObjectId,
  actorType: 'USER' | 'SUPER_ADMIN' | 'SYSTEM' | 'ANONYMOUS',
  tenantId?: ObjectId,
  action: string,
  resourceType: string,
  resourceId?: string,
  requestId?: string,
  metadata: Mixed,         // Stripped of secrets/tokens
  ipAddress?: string,
  userAgent?: string,
  createdAt: Date          // TTL index: 365 days
}
```

### `email_delivery_logs`
Transactional delivery tracking with a 90-day retention policy.
```typescript
{
  _id: ObjectId,
  recipient: string,
  template: string,
  provider: 'gmail' | 'zepto' | 'mock',
  deliveryStatus: 'QUEUED' | 'ACCEPTED' | 'FAILED' | 'DELIVERED',
  providerMessageId?: string,
  attemptCount: number,
  errorDetails?: string,   // Credentials redacted
  createdAt: Date,         // TTL index: 90 days
  updatedAt: Date
}
```

### `customers`
Customer directories scoped strictly per business tenant.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,       // ref: 'Tenant'
  branchId?: ObjectId,      // ref: 'Branch'
  customerCode: string,     // 'CUST-00001' (Unique per tenant)
  firstName: string,
  lastName?: string,
  fullName: string,
  email?: string,
  normalizedEmail?: string, // Sparse indexed per tenant
  phone: string,
  normalizedPhone: string,  // Indexed per tenant
  countryCallingCode: string, // default '+91'
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY',
  dateOfBirth?: Date,
  address?: { street?: string, city?: string, state?: string, postalCode?: string, country?: string },
  emergencyContact?: { name?: string, phone?: string, relation?: string },
  customFields: Record<string, unknown>, // Dynamic industry attributes
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED',
  registrationSource: 'MANUAL' | 'PUBLIC_QR' | 'API',
  registrationFormId?: ObjectId,
  registrationFormVersion?: number,
  registeredAt: Date,
  createdBy?: ObjectId,
  updatedBy?: ObjectId,
  archivedAt?: Date,
  createdAt: Date,
  updatedAt: Date
}
```

### `registrationforms`
Configured registration forms for walk-in and online customer onboarding.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  name: string,
  templateType: 'GYM' | 'PG_HOSTEL' | 'LIBRARY' | 'YOGA' | 'GENERAL' | 'CUSTOM',
  description?: string,
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED',
  currentPublishedVersion: number,
  publicToken?: string,     // 64-character unpredictable hex token
  fields: Array<IFormFieldDefinition>,
  submitMessage: string,
  createdBy: ObjectId,
  updatedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `registrationformversions`
Immutable version snapshots of published forms.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  formId: ObjectId,         // ref: 'RegistrationForm'
  version: number,
  title: string,
  description?: string,
  fields: Array<IFormFieldDefinition>,
  submitMessage: string,
  publishedAt: Date,
  publishedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `registrationsubmissions`
Audit trail and idempotency ledger for customer submissions.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  formId: ObjectId,
  formVersion: number,
  customerId: ObjectId,     // ref: 'Customer'
  idempotencyKey?: string,  // Unique per tenant (sparse)
  submissionSource: string, // 'PUBLIC_QR'
  ipAddress?: string,
  userAgent?: string,
  submittedAt: Date,
  createdAt: Date,
  updatedAt: Date
}
```

### `membershipplans`
Business-configurable membership plans with duration units and minor-unit pricing.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,       // ref: 'Tenant'
  name: string,
  code?: string,
  description?: string,
  category?: string,
  duration: number,         // integer >= 1
  durationUnit: 'DAYS' | 'MONTHS' | 'YEARS',
  price: number,            // Integer minor units (e.g. paise)
  currency: string,         // default: 'INR'
  billingInterval: 'ONCE' | 'RECURRING',
  includedBenefits: string[],
  applicableBranchIds: ObjectId[], // Empty = all branches
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED',
  createdBy: ObjectId,
  updatedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `customcharges`
Auxiliary fees, kit charges, and locker rentals.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  name: string,
  description?: string,
  amount: number,           // Integer minor units
  currency: string,
  type: 'ONE_TIME' | 'RECURRING' | 'PER_MEMBERSHIP_PERIOD',
  isTaxable: boolean,
  applicableBranchIds: ObjectId[],
  status: 'ACTIVE' | 'INACTIVE',
  createdBy: ObjectId,
  updatedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `customermemberships`
Customer membership contracts, snapshots, and lifecycle tracking.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  customerId: ObjectId,     // ref: 'Customer'
  branchId: ObjectId,       // ref: 'Branch'
  planId?: ObjectId,        // ref: 'MembershipPlan'
  planSnapshot: {
    name: string,
    duration: number,
    durationUnit: string,
    price: number,
    currency: string,
    category?: string,
    includedBenefits?: string[]
  },
  membershipNumber: string, // Unique per tenant
  category: string,
  startDate: Date,
  endDate: Date,
  basePrice: number,
  currency: string,
  discount?: {
    type: 'FIXED' | 'PERCENTAGE',
    value: number,
    amount: number,
    reason?: string
  },
  customCharges: Array<{
    chargeId?: ObjectId,
    name: string,
    type: string,
    amount: number,
    currency: string
  }>,
  totalAmount: number,
  status: 'SCHEDULED' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED' | 'ON_HOLD',
  holdHistory: Array<{
    holdStartDate: Date,
    holdEndDate?: Date,
    reason?: string,
    daysOnHold?: number,
    heldBy: ObjectId
  }>,
  cancellation?: {
    cancelledAt?: Date,
    reason?: string,
    cancelledBy?: ObjectId
  },
  previousMembershipId?: ObjectId,
  renewedToMembershipId?: ObjectId,
  idempotencyKey?: string,
  createdBy: ObjectId,
  updatedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `invoicecounters`
Tenant-scoped sequential invoice numbering counters.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  period: string,           // '2026' (UTC Year)
  seq: number,              // Incrementing sequence counter
  createdAt: Date,
  updatedAt: Date
}
```

### `invoices`
Immutable customer invoice documents and line items.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,
  invoiceNumber: string,    // 'INV-YYYY-XXXXXX' (Unique per tenant)
  customerId: ObjectId,
  membershipId?: ObjectId,
  issueDate: Date,
  dueDate: Date,
  businessSnapshot: {
    name: string,
    category: string,
    address?: any,
    logoUrl?: string,
    contactEmail?: string,
    contactPhone?: string
  },
  customerSnapshot: {
    customerCode: string,
    fullName: string,
    email?: string,
    phone: string,
    address?: any
  },
  lineItems: Array<{
    description: string,
    type: 'PLAN' | 'CHARGE' | 'CUSTOM_CHARGE' | 'DISCOUNT' | 'TAX' | 'CUSTOM',
    quantity: number,
    unitPrice: number,
    totalPrice: number,
    currency: string
  }>,
  subtotal: number,
  discountTotal: number,
  taxTotal: number,
  totalAmount: number,
  currency: string,
  status: 'ISSUED' | 'VOID' | 'OVERDUE',
  voidDetails?: {
    voidedAt: Date,
    reason: string,
    voidedBy: ObjectId
  },
  idempotencyKey?: string,
  createdBy: ObjectId,
  updatedBy: ObjectId,
  createdAt: Date,
  updatedAt: Date
}
```

### `attendance_qrs`
Cryptographically secure QR codes for branch check-in/out.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,       // ref: 'Tenant'
  branchId: ObjectId,       // ref: 'Branch'
  tokenHash: string,        // SHA-256 hash of 32-byte crypto random token (Unique)
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED',
  expiresAt?: Date,
  lastRotatedAt?: Date,
  createdBy: ObjectId,      // ref: 'User'
  createdAt: Date,
  updatedAt: Date
}
```

### `attendance_logs`
Records every customer check-in, check-out, manual correction, and status transition.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,       // ref: 'Tenant'
  branchId: ObjectId,       // ref: 'Branch'
  customerId: ObjectId,     // ref: 'Customer'
  membershipId?: ObjectId,   // ref: 'CustomerMembership'
  status: 'OPEN' | 'CLOSED' | 'AUTO_CLOSED' | 'CORRECTED' | 'VOID',
  method: 'QR_SCAN' | 'MANUAL_STAFF' | 'KIOSK' | 'BIOMETRIC',
  checkInTime: Date,
  checkOutTime?: Date,
  durationMinutes?: number,
  locationVerification: {
    status: 'VERIFIED' | 'FAILED' | 'SKIPPED' | 'OVERRIDDEN',
    distanceMeters?: number,
    accuracyMeters?: number,
    reason?: string
  },
  correctionDetails?: {
    originalCheckInTime?: Date,
    originalCheckOutTime?: Date,
    reason: string,
    correctedBy: ObjectId,   // ref: 'User'
    correctedAt: Date
  },
  voidDetails?: {
    reason: string,
    voidedBy: ObjectId,      // ref: 'User'
    voidedAt: Date
  },
  manualEntryReason?: string,
  staffNotes?: string,
  idempotencyKey?: string,
  createdBy?: ObjectId,      // ref: 'User'
  updatedBy?: ObjectId,      // ref: 'User'
  createdAt: Date,
  updatedAt: Date
}
```

### `review_qrs`
Review QR configuration, branding, theme, and hashed token metadata.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,           // ref: 'Tenant'
  branchId?: ObjectId,          // ref: 'Branch'
  name: string,
  code: string,                 // e.g. 'REV-QR-4F8A12'
  tokenHash: string,            // SHA-256 hash of 32-byte crypto token (Unique)
  status: 'ACTIVE' | 'INACTIVE' | 'ROTATED',
  expiresAt?: Date,
  greeting?: string,
  description?: string,
  theme: {
    primaryColor?: string,
    backgroundColor?: string,
    logoUrl?: string
  },
  googleReviewUrl?: string,
  publicReviewEnabled: boolean, // default: true
  rotatedAt?: Date,
  lastRotatedBy?: ObjectId,     // ref: 'User'
  deactivatedAt?: Date,
  deactivatedBy?: ObjectId,     // ref: 'User'
  createdBy: ObjectId,          // ref: 'User'
  updatedBy: ObjectId,          // ref: 'User'
  createdAt: Date,
  updatedAt: Date
}
```

### `review_feedbacks`
Customer feedback, 1-to-5 star rating, service recovery status, and anti-gating audit record.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,           // ref: 'Tenant'
  branchId?: ObjectId,          // ref: 'Branch'
  reviewQrId?: ObjectId,        // ref: 'ReviewQr'
  customerId?: ObjectId,        // ref: 'Customer' (auto-linked if phone/email matched)
  customerName: string,         // default: 'Anonymous'
  customerEmail?: string,
  customerPhone?: string,
  rating: number,               // 1 to 5 integer
  feedbackText?: string,
  tags?: string[],
  feedbackStatus: 'NEW' | 'UNDER_REVIEW' | 'CONTACTED' | 'RESOLVED' | 'CLOSED',
  source: 'PUBLIC_QR' | 'DIRECT_LINK' | 'MANUAL',
  publicReviewLinkShown: boolean, // Unconditional anti-gating audit verification
  idempotencyKey?: string,
  submittedAt: Date,
  resolvedAt?: Date,
  resolvedBy?: ObjectId,        // ref: 'User'
  resolutionNotes?: string,
  createdAt: Date,
  updatedAt: Date
}
```

### `review_internal_notes`
Confidential staff internal notes for customer service recovery.
```typescript
{
  _id: ObjectId,
  tenantId: ObjectId,           // ref: 'Tenant'
  feedbackId: ObjectId,         // ref: 'ReviewFeedback'
  staffId: ObjectId,            // ref: 'User'
  note: string,                 // 1-2000 characters
  createdAt: Date,
  updatedAt: Date
}
```

---

## 2. Database Indexes & Constraints

| Collection | Index Fields | Type / Constraint | Purpose |
| :--- | :--- | :--- | :--- |
| `users` | `{ email: 1 }` | Unique | Normalized email lookup |
| `pending_registrations` | `{ email: 1 }` | Unique | Onboarding staging |
| `pending_registrations` | `{ expiresAt: 1 }` | TTL (0s) | Auto-cleanup of abandoned registrations |
| `tenants` | `{ slug: 1 }` | Unique | Workspace URL routing |
| `tenant_memberships` | `{ userId: 1, tenantId: 1 }` | **Compound Unique** | Multi-membership integrity |
| `branches` | `{ tenantId: 1, isDefault: 1 }` | Compound | Default branch routing |
| `otp_verifications` | `{ email: 1, purpose: 1, isUsed: 1 }` | Compound | Fast active OTP matching |
| `sessions` | `{ refreshTokenHash: 1 }` | Standard | Session lookup on refresh |
| `sessions` | `{ previousTokenHashes: 1 }` | Standard | Refresh token reuse detection |
| `job_locks` | `{ name: 1 }` | Unique | Mutual exclusion across instances |
| `reminder_claims` | `{ subscriptionId: 1, periodEnd: 1, milestone: 1 }` | **Compound Unique** | Zero duplicate reminder guarantee |
| `audit_logs` | `{ createdAt: 1 }` | TTL (31536000s) | 365-day compliance retention policy |
| `email_delivery_logs` | `{ createdAt: 1 }` | TTL (7776000s) | 90-day delivery log retention policy |
| `customers` | `{ tenantId: 1, customerCode: 1 }` | **Compound Unique** | Unique customer identifier per business |
| `customers` | `{ tenantId: 1, normalizedPhone: 1 }` | **Compound Unique** | Fast lookup & duplicate phone prevention |
| `customers` | `{ tenantId: 1, normalizedEmail: 1 }` | Compound (Sparse) | Fast lookup & duplicate email prevention |
| `customers` | `{ tenantId: 1, status: 1, createdAt: -1 }` | Compound | Fast filtered paginated listings |
| `customers` | `{ tenantId: 1, branchId: 1 }` | Compound | Branch-level customer queries |
| `customers` | `{ tenantId: 1, userId: 1 }` | Compound (Sparse) | Customer auth user mapping |
| `registrationforms` | `{ publicToken: 1 }` | **Unique (Sparse)** | Unpredictable public QR routing |
| `registrationforms` | `{ tenantId: 1 }` | **Partial Unique** (`status: 'ACTIVE'`) | At most ONE active form per tenant constraint |
| `registrationforms` | `{ tenantId: 1, status: 1 }` | Compound | Tenant form management |
| `registrationformversions` | `{ tenantId: 1, formId: 1, version: 1 }` | **Compound Unique** | Immutable published version uniqueness |
| `registrationsubmissions` | `{ tenantId: 1, idempotencyKey: 1 }` | **Compound Unique (Sparse)** | Safe idempotency deduplication |
| `membershipplans` | `{ tenantId: 1, status: 1 }` | Compound | Fast status-based plan lookups |
| `membershipplans` | `{ tenantId: 1, createdAt: -1 }` | Compound | Reverse-chronological listings |
| `membershipplans` | `{ tenantId: 1, name: 1 }` | Compound | Name-based uniqueness and search |
| `customcharges` | `{ tenantId: 1, status: 1 }` | Compound | Active charges listing |
| `customcharges` | `{ tenantId: 1, createdAt: -1 }` | Compound | Reverse-chronological listings |
| `customermemberships` | `{ tenantId: 1, membershipNumber: 1 }` | **Compound Unique** | Unique membership identifier per tenant |
| `customermemberships` | `{ tenantId: 1, customerId: 1, createdAt: -1 }` | Compound | Customer membership history |
| `customermemberships` | `{ tenantId: 1, status: 1, endDate: 1 }` | Compound | Overlap checking & expiry queries |
| `customermemberships` | `{ tenantId: 1, branchId: 1, status: 1 }` | Compound | Branch-level membership queries |
| `customermemberships` | `{ tenantId: 1, idempotencyKey: 1 }` | **Compound Unique (Sparse)** | Deduplication of concurrent creations |
| `invoicecounters` | `{ tenantId: 1, period: 1 }` | **Compound Unique** | Tenant sequential numbering lock |
| `invoices` | `{ tenantId: 1, invoiceNumber: 1 }` | **Compound Unique** | Tenant-scoped sequential invoice numbering |
| `invoices` | `{ tenantId: 1, customerId: 1, issueDate: -1 }` | Compound | Customer invoice history |
| `invoices` | `{ tenantId: 1, status: 1, dueDate: 1 }` | Compound | Due date and status queries |
| `invoices` | `{ tenantId: 1, idempotencyKey: 1 }` | **Compound Unique (Sparse)** | Safe invoice deduplication |
| `attendance_qrs` | `{ tokenHash: 1 }` | **Unique** | Cryptographic token lookup |
| `attendance_qrs` | `{ tenantId: 1, branchId: 1, status: 1 }` | **Partial Unique** (`status: 'ACTIVE'`) | At most ONE active QR code per branch |
| `attendance_logs` | `{ tenantId: 1, customerId: 1, status: 1 }` | **Partial Unique** (`status: 'OPEN'`) | Single concurrent open session per customer |
| `attendance_logs` | `{ tenantId: 1, idempotencyKey: 1 }` | **Partial Unique** (`idempotencyKey: { $type: 'string' }`) | Check-in deduplication |
| `attendance_logs` | `{ tenantId: 1, branchId: 1, checkInTime: -1 }` | Compound | Branch-level chronological attendance |
| `attendance_logs` | `{ tenantId: 1, customerId: 1, checkInTime: -1 }` | Compound | Customer attendance history |
| `attendance_logs` | `{ tenantId: 1, status: 1, checkInTime: -1 }` | Compound | Live currently-inside query & logs |
| `review_qrs` | `{ tokenHash: 1 }` | **Unique** | Public QR cryptographic token resolution |
| `review_qrs` | `{ tenantId: 1, code: 1 }` | **Compound Unique** | Unique review QR code per business |
| `review_qrs` | `{ tenantId: 1, branchId: 1, status: 1 }` | Compound | Branch QR code lookup |
| `review_qrs` | `{ tenantId: 1, createdAt: -1 }` | Compound | Reverse-chronological QR list |
| `review_feedbacks` | `{ tenantId: 1, createdAt: -1 }` | Compound | Reverse-chronological feedback list |
| `review_feedbacks` | `{ tenantId: 1, rating: 1 }` | Compound | Rating-based feedback filtering |
| `review_feedbacks` | `{ tenantId: 1, feedbackStatus: 1 }` | Compound | Status-based feedback filtering |
| `review_feedbacks` | `{ tenantId: 1, branchId: 1, createdAt: -1 }` | Compound | Branch-level feedback history |
| `review_feedbacks` | `{ tenantId: 1, customerId: 1 }` | Compound | Customer-specific feedback records |
| `review_feedbacks` | `{ tenantId: 1, idempotencyKey: 1 }` | **Partial Unique** (`idempotencyKey: { $type: 'string' }`) | Feedback submission deduplication |
| `review_internal_notes` | `{ tenantId: 1, feedbackId: 1, createdAt: -1 }` | Compound | Chronological internal staff notes per feedback |
| `payments` | `{ tenantId: 1, paymentNumber: 1 }` | **Compound Unique** | Unique sequential payment number per business |
| `payments` | `{ tenantId: 1, customerId: 1, paymentDate: -1 }` | Compound | Customer chronological payment history |
| `payments` | `{ tenantId: 1, status: 1, paymentDate: -1 }` | Compound | Status-filtered payment listings |
| `payments` | `{ tenantId: 1, 'gateway.orderId': 1 }` | Compound (Partial) | Fast gateway order lookups |
| `payments` | `{ tenantId: 1, idempotencyKey: 1 }` | **Partial Unique** (`idempotencyKey: { $type: 'string' }`) | Payment creation deduplication |
| `payment_receipts` | `{ tenantId: 1, receiptNumber: 1 }` | **Compound Unique** | Unique sequential receipt identifier |
| `payment_receipts` | `{ tenantId: 1, paymentId: 1 }` | **Compound Unique** | One receipt per payment invariant |
| `payment_receipts` | `{ tenantId: 1, customerId: 1, issuedAt: -1 }` | Compound | Customer receipt history |
| `payment_counters` | `{ tenantId: 1, period: 1, type: 1 }` | **Compound Unique** | Atomic sequence generation lock |
| `customer_payment_reminder_claims` | `{ tenantId: 1, invoiceId: 1, milestone: 1 }` | **Compound Unique** | Single-send guarantee across distributed workers |
| `meter_readings` | `{ tenantId: 1, customerId: 1, readingDate: -1 }` | Compound | Customer meter reading history |
| `meter_readings` | `{ tenantId: 1, status: 1 }` | Compound | Status-filtered meter reading lists |
| `tenants` | `{ createdAt: -1 }` | Single Field | Reverse-chronological platform business listing |
| `tenants` | `{ status: 1, createdAt: -1 }` | Compound | Fast status-filtered business listing |
| `audit_logs` | `{ actorType: 1, createdAt: -1 }` | Compound | Platform audit log filtering by actorType |
