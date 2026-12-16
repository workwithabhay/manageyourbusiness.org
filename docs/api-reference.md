# API Reference & Endpoint Specifications

All endpoints are versioned under `/api/v1` (with standard health checks also mounted at `/health`).

### Standard Response Format
```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {},
  "meta": {
    "requestId": "2c62c938-16e5-42a9-b3a1-efd5dc57bf5c"
  }
}
```

### Standard Error Format
```json
{
  "success": false,
  "message": "Human readable error description",
  "error": {
    "code": "AUTH_SESSION_EXPIRED",
    "details": null
  },
  "meta": {
    "requestId": "2c62c938-16e5-42a9-b3a1-efd5dc57bf5c"
  }
}
```

---

## 1. Authentication Endpoints (`/api/v1/auth`)

### `POST /api/v1/auth/register`
Persists complete onboarding information in `pending_registrations` and dispatches a 6-digit verification code.
- **Rate Limit**: 5 attempts/hour/email.
- **Request Body**:
  ```json
  {
    "name": "Jane Owner",
    "email": "jane@mygym.com",
    "phone": "+919876543210",
    "businessName": "Iron Gym & Fitness",
    "businessCategory": "Gym & Fitness",
    "address": {
      "street": "12 Residency Road",
      "city": "Bengaluru",
      "state": "Karnataka",
      "pinCode": "560025",
      "country": "India",
      "timezone": "Asia/Kolkata"
    },
    "description": "Boutique functional fitness club"
  }
  ```
- **Response**: `201 Created`

### `POST /api/v1/auth/verify-email`
Accepts **strictly** `email` and `otp`. Consumes the OTP atomically, executes an ACID transaction provisioning `tenants`, `tenant_memberships`, `branches`, and `saas_subscriptions` (30-day trial), issues a 15-minute access JWT, and sets a 24-hour HttpOnly refresh cookie.
- **Request Body**:
  ```json
  {
    "email": "jane@mygym.com",
    "otp": "482910"
  }
  ```
- **Response**: `200 OK` (includes `accessToken`, `user`, `tenant`, `role`, and sets `refreshToken` cookie).

### `POST /api/v1/auth/login`
Requests login OTP for an existing active user.
- **Request Body**: `{ "email": "jane@mygym.com" }`
- **Response**: `200 OK`

### `POST /api/v1/auth/verify-login-otp`
Validates 6-digit login OTP, initializes 24-hour session, returns access token, and sets rotating refresh cookie.
- **Request Body**: `{ "email": "jane@mygym.com", "otp": "482910" }`
- **Response**: `200 OK`

### `POST /api/v1/auth/resend-otp`
Requests a fresh OTP subject to a 60-second cooldown.
- **Request Body**: `{ "email": "jane@mygym.com", "purpose": "LOGIN" }`
- **Response**: `200 OK`

### `POST /api/v1/auth/refresh`
Rotates refresh token and issues a new 15-minute access JWT while strictly preserving the 24-hour absolute session ceiling.
- **Request Body / Cookie**: `{ "refreshToken": "<raw-token>" }`
- **Response**: `200 OK`

### `POST /api/v1/auth/logout`
Revokes current session and clears the refresh cookie.
- **Headers**: `Authorization: Bearer <accessToken>`
- **Response**: `200 OK`

### `POST /api/v1/auth/logout-all`
Revokes all active sessions across all devices for the authenticated user.
- **Headers**: `Authorization: Bearer <accessToken>`
- **Response**: `200 OK`

### `GET /api/v1/auth/me`
Returns current user profile, active tenant ID, role, and remaining session seconds.
- **Headers**: `Authorization: Bearer <accessToken>`
- **Response**: `200 OK`

---

## 2. Business Management Endpoints (`/api/v1/business`)

### `GET /api/v1/business/context`
Returns complete operational context (tenant, membership role, default branch, subscription status, trial remaining days).
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`.
- **Accessibility**: Accessible even when suspended or expired so client application can display status notices and renewal actions.
- **Response**: `200 OK`

### `GET /api/v1/business/profile`
Retrieves tenant business profile, address, owner contact, and branches.
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`, `tenantStatusGuard`.
- **Response**: `200 OK` (or `403 TENANT_SUSPENDED` if business is suspended).

### `PATCH /api/v1/business/profile`
Updates business profile details.
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`, `tenantStatusGuard`, `subscriptionGuard`, `requireRoles(OWNER, ADMIN)`.
- **Response**: `200 OK`

---

## 3. Subscription & Pricing Endpoints (`/api/v1/subscriptions`)

### `GET /api/v1/subscriptions/plans`
Returns list of active commercial SaaS plans from database.
- **Response**: `200 OK` (Starter: ₹299, Growth: ₹799, Business: ₹1,099).

### `GET /api/v1/subscriptions/current`
Returns active subscription status, plan details, and remaining validity days. Accessible even after expiry to facilitate renewals.
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`.
- **Response**: `200 OK`

### `GET /api/v1/subscriptions/history`
Retrieves historical billing periods and subscription audit events.
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`.
- **Response**: `200 OK`

### `POST /api/v1/subscriptions/checkout-intent`
Prepares a valid purchase order and intent record with status `PAYMENT_PENDING` (ready for Razorpay in Phase 2).
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`, `requireRoles(OWNER, ADMIN)`.
- **Request Body**: `{ "planId": "growth" }`
- **Response**: `201 Created`

---

## 4. Platform Super Admin Endpoints (`/api/v1/super-admin`)

All administrative routes except authentication require `authenticate` and `requireSuperAdmin` middleware. Access is strictly restricted to emails present in `SUPER_ADMIN_EMAILS` / `SUPER_ADMIN_EMAIL`.

### `POST /api/v1/super-admin/auth/login`
Requests a 6-digit OTP for platform Super Admin. Restricted to allowlisted emails. Non-allowlisted emails return generic message without creating OTP records.
- **Rate Limit**: 5 attempts per 15 minutes (`superAdminRateLimiter`)
- **Request Body**: `{ "email": "admin@yourdomain.com" }`

### `POST /api/v1/super-admin/auth/verify-otp`
Verifies Super Admin OTP, atomically marks OTP consumed, and issues platform administrative tokens (`role: SUPER_ADMIN`, `tenantId: null`).
- **Rate Limit**: 5 attempts per 15 minutes (`superAdminRateLimiter`)
- **Request Body**: `{ "email": "admin@yourdomain.com", "otp": "112233" }`

### `POST /api/v1/super-admin/auth/refresh`
Refreshes platform access token using rotating refresh cookie or request body.
- **Request Body** *(optional)*: `{ "refreshToken": "..." }`

### `POST /api/v1/super-admin/auth/logout`
Revokes the current platform administrative session and clears refresh token cookie.
- **Headers**: `Authorization: Bearer <superAdminToken>`

### `GET /api/v1/super-admin/auth/me`
Retrieves authenticated Super Admin profile and active session expiration metadata.
- **Headers**: `Authorization: Bearer <superAdminToken>`

### `POST /api/v1/super-admin/auth/sessions/:sessionId/revoke`
Revokes an administrative or platform session immediately, blocking token refresh and access.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Request Body** *(optional)*: `{ "reason": "Administrative revocation" }`

### `GET /api/v1/super-admin/dashboard/overview`
Retrieves cross-tenant platform aggregates across:
1. Business overview (total, active, suspended, archived, category breakdown, growth curves)
2. Customer overview (total, active, inactive, defaulters count, growth over time)
3. SaaS subscription overview (plan tier distribution, upcoming expirations, conversion rate)
4. Verified revenue in integer paise (tenant customer collections vs SaaS subscription revenue, net revenue after refunds, payment method distribution)
5. Operational health (MongoDB status, live ping latency, failed webhooks count)
- **Headers**: `Authorization: Bearer <superAdminToken>`

### `GET /api/v1/super-admin/analytics`
Generates time-series analytics filtered by date range, business category, or plan tier.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Query Parameters**:
  - `startDate`: string (ISO date, e.g., `2026-01-01T00:00:00.000Z`)
  - `endDate`: string (ISO date, e.g., `2026-12-31T23:59:59.000Z`, must be $\ge startDate$)
  - `category`: string (`Gym & Fitness`, `PG`, `Hostel`, `Library`, `Yoga`, `Other`)
  - `planTier`: string (`starter`, `growth`, `business`)

### `GET /api/v1/super-admin/businesses` (also accessible via `/tenants`)
Lists businesses with pagination, filters, and batch metrics resolution. Free-text search sanitizes regex special characters.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Query Parameters**:
  - `page`: number (default: 1)
  - `limit`: number (default: 20, max: 100)
  - `search`: string (matches business name or slug; regex characters escaped)
  - `status`: string (`ACTIVE`, `SUSPENDED`, `ARCHIVED`)
  - `category`: string
  - `sortBy`: string (`createdAt`, `name`)
  - `sortOrder`: string (`asc`, `desc`)

### `GET /api/v1/super-admin/businesses/:tenantId` (also accessible via `/tenants/:tenantId`)
Retrieves deep business detail including owner profile, branches, SaaS subscription, customer counts, verified financial totals (paise), and recent audit events.
- **Headers**: `Authorization: Bearer <superAdminToken>`

### `POST /api/v1/super-admin/businesses/:tenantId/suspend` (also accessible via `/tenants/:tenantId/suspend`)
Suspends a business tenant with mandatory reason, recording admin ID and timestamp. Preserves all tenant records while blocking staff access via `tenantStatusGuard`.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Request Body**: `{ "reason": "Terms of service violation" }`

### `POST /api/v1/super-admin/businesses/:tenantId/reactivate` (also accessible via `/tenants/:tenantId/reactivate`)
Reactivates a suspended business tenant and clears suspension flags, immediately restoring operations.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Request Body** *(optional)*: `{ "reason": "Compliance documentation verified" }`

### `GET /api/v1/super-admin/businesses/:tenantId/subscription`
Retrieves SaaS subscription details and active plan specifications for the specified tenant.
- **Headers**: `Authorization: Bearer <superAdminToken>`

### `PUT /api/v1/super-admin/businesses/:tenantId/subscription`
Manually adjusts tenant SaaS subscription tier, extends expiration (`extendDays`), or changes status, logging an immutable audit record.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Request Body**:
  ```json
  {
    "planTier": "growth",
    "extendDays": 30,
    "status": "ACTIVE",
    "reason": "Promotional enterprise trial extension"
  }
  ```

### `GET /api/v1/super-admin/audit-logs`
Retrieves paginated platform audit logs with credentials and secrets (`token`, `password`, `otp`, `secret`) automatically redacted.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Query Parameters**:
  - `page`: number (default: 1)
  - `limit`: number (default: 20, max: 100)
  - `actorType`: string (`USER`, `SUPER_ADMIN`, `SYSTEM`, `ANONYMOUS`)
  - `action`: string
  - `resourceType`: string
  - `tenantId`: string
  - `startDate`: string (ISO date)
  - `endDate`: string (ISO date)

### `GET /api/v1/super-admin/health/metrics`
Retrieves operational health indicators including process uptime, memory consumption (`rssMb`, `heapUsedMb`), database readiness, and traffic metrics.
- **Headers**: `Authorization: Bearer <superAdminToken>`

---

---

## 6. Customer Management Endpoints (`/api/v1/customers`)

### `GET /api/v1/customers`
List customers with server-side pagination, search, and filters.
- **Middleware**: `authenticate`, `resolveTenant`, `requireMembership`, `tenantStatusGuard`, `subscriptionGuard`, `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`.
- **Query Parameters**:
  - `page`: number (default: 1)
  - `limit`: number (default: 20, max: 100)
  - `search`: string (matches fullName, customerCode, phone, normalizedPhone, normalizedEmail)
  - `status`: string (`ACTIVE`, `INACTIVE`, `ARCHIVED`)
  - `branchId`: string (branch ObjectId)
  - `source`: string (`MANUAL`, `PUBLIC_QR`)
  - `sortBy`: string (`createdAt`, `fullName`, `customerCode`, `status`)
  - `sortOrder`: string (`asc`, `desc`)
- **Response**: `200 OK`

### `GET /api/v1/customers/:id`
Retrieve detailed profile of a single customer.
- **Response**: `200 OK`

### `POST /api/v1/customers`
Manually create a new customer record.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Request Body**:
  ```json
  {
    "firstName": "Rohit",
    "lastName": "Sharma",
    "phone": "9876543210",
    "email": "rohit@example.com",
    "gender": "MALE",
    "dateOfBirth": "1995-04-30",
    "address": {
      "street": "12 Marine Drive",
      "city": "Mumbai",
      "state": "Maharashtra",
      "postalCode": "400020"
    },
    "emergencyContact": {
      "name": "Anushka Sharma",
      "phone": "9876500000",
      "relation": "Spouse"
    },
    "customFields": {
      "bloodGroup": "B+",
      "fitnessGoal": "Endurance"
    }
  }
  ```
- **Response**: `201 Created`

### `PUT /api/v1/customers/:id`
Safe partial update of customer profile. Core protected fields (`tenantId`, `customerCode`, `registrationSource`) cannot be overwritten.
- **Response**: `200 OK`

### `PATCH /api/v1/customers/:id/status`
Transition customer status (`ACTIVE` or `INACTIVE`).
- **Request Body**: `{ "status": "INACTIVE" }`
- **Response**: `200 OK`

### `DELETE /api/v1/customers/:id`
Soft-delete / archive customer.
- **Response**: `200 OK`

---

## 7. Registration Form Builder Endpoints (`/api/v1/registration-forms`)

### `GET /api/v1/registration-forms`
List all registration forms for the authenticated tenant.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

### `GET /api/v1/registration-forms/active`
Retrieve currently active form with its latest published version.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

### `GET /api/v1/registration-forms/:id`
Retrieve specific form definition.

### `POST /api/v1/registration-forms`
Create a new registration form (from template `GYM`, `PG_HOSTEL`, `LIBRARY`, `YOGA`, `GENERAL` or `CUSTOM`).
- **Middleware**: `requireRoles(OWNER, ADMIN)`.
- **Request Body**:
  ```json
  {
    "name": "Main Gym Onboarding Form",
    "templateType": "GYM",
    "description": "Onboarding form for new gym members"
  }
  ```
- **Response**: `201 Created`

### `PUT /api/v1/registration-forms/:id`
Update draft form fields, name, description, or submit message.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

### `POST /api/v1/registration-forms/:id/publish`
Publish an immutable version snapshot of the form.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.
- **Response**: `200 OK`

### `POST /api/v1/registration-forms/:id/activate`
Atomically activate form, automatically setting any other active form for this tenant to `INACTIVE`.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

### `POST /api/v1/registration-forms/:id/deactivate`
Deactivate form.

### `DELETE /api/v1/registration-forms/:id`
Archive form.

### `GET /api/v1/registration-forms/:id/versions`
Get version history snapshots for the form.

---

## 8. Registration QR Endpoints (`/api/v1/registration-qr`)

### `GET /api/v1/registration-qr`
Retrieve registration URL and public token for the tenant's active form.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Response**:
  ```json
  {
    "registrationUrl": "http://localhost:3000/register/9a8f...",
    "publicToken": "9a8f...",
    "formId": "...",
    "formName": "Main Gym Onboarding Form",
    "currentPublishedVersion": 1,
    "businessName": "Power Gym",
    "category": "Gym & Fitness"
  }
  ```

### `POST /api/v1/registration-qr/rotate`
Invalidates the existing public token and generates a new secure 64-character token.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.
- **Response**: `200 OK`

---

## 9. Public Customer Registration Endpoints (`/api/v1/public/registration`)

*No authentication headers required. Tenant and form resolved via publicToken.*

### `GET /api/v1/public/registration/:token`
Retrieve public-safe schema of the active published registration form.
- **Rate Limit**: Dedicated public registration rate limiter.
- **Response**:
  ```json
  {
    "title": "Main Gym Form v1.0",
    "description": "Please fill out your details",
    "businessName": "Power Gym",
    "category": "Gym & Fitness",
    "version": 1,
    "fields": [
      {
        "key": "firstName",
        "label": "First Name",
        "type": "TEXT",
        "required": true
      }
    ],
    "submitMessage": "Welcome to Power Gym!"
  }
  ```

### `POST /api/v1/public/registration/:token/submit`
Public customer registration submission with dynamic data.
- **Rate Limit**: Dedicated public registration rate limiter.
- **Request Body**:
  ```json
  {
    "idempotencyKey": "client-uuid-optional",
    "data": {
      "firstName": "Ananya",
      "lastName": "Sen",
      "phone": "9988776655",
      "email": "ananya@example.com",
      "fitnessGoal": "Weight Loss"
    }
  }
  ```
- **Response**: `201 Created` (or `200 OK` if idempotent replay)
  ```json
  {
    "success": true,
    "message": "Welcome to Power Gym!",
    "data": {
      "customer": {
        "id": "...",
        "customerCode": "CUST-00001",
        "firstName": "Ananya",
        "lastName": "Sen",
        "fullName": "Ananya Sen",
        "phone": "9988776655",
        "email": "ananya@example.com"
      },
      "whatsappUrl": "https://wa.me/919988776655?text=Hi%20Ananya...",
      "submissionId": "...",
      "isIdempotentReplay": false
    }
  }
  ```

---

## 10. Membership Plans Endpoints (`/api/v1/membership-plans`)

### `GET /api/v1/membership-plans`
List membership plans with pagination, search, status, and branch filters.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER, ACCOUNTANT)`.

### `GET /api/v1/membership-plans/:id`
Get membership plan details by ID.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER, ACCOUNTANT)`.

### `POST /api/v1/membership-plans`
Create a new membership plan.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.
- **Request Body**:
  ```json
  {
    "name": "Gold Annual Membership",
    "code": "GOLD-ANNUAL",
    "description": "Full access to facility and amenities",
    "category": "FITNESS",
    "duration": 1,
    "durationUnit": "YEARS",
    "price": 1800000,
    "currency": "INR",
    "includedBenefits": ["Gym Access", "Locker", "Spa"],
    "applicableBranchIds": ["6b06..."]
  }
  ```
- **Response**: `201 Created`

### `PUT /api/v1/membership-plans/:id`
Update existing membership plan (blocked if archived).
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

### `PATCH /api/v1/membership-plans/:id/status`
Update plan status (`ACTIVE`, `INACTIVE`, `ARCHIVED`).
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

### `DELETE /api/v1/membership-plans/:id`
Soft-archive a membership plan.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

---

## 11. Custom Charges Endpoints (`/api/v1/custom-charges`)

### `GET /api/v1/custom-charges`
List custom charges with filtering and pagination.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`.

### `GET /api/v1/custom-charges/:id`
Get custom charge details by ID.

### `POST /api/v1/custom-charges`
Create a custom charge.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.
- **Request Body**:
  ```json
  {
    "name": "One-Time Admission Kit",
    "description": "Welcome kit and access keycard",
    "amount": 150000,
    "type": "ONE_TIME",
    "isTaxable": true,
    "applicableBranchIds": []
  }
  ```

### `PUT /api/v1/custom-charges/:id`
Update custom charge.
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

### `DELETE /api/v1/custom-charges/:id`
Deactivate custom charge (`status: INACTIVE`).
- **Middleware**: `requireRoles(OWNER, ADMIN)`.

---

## 12. Customer Memberships Endpoints (`/api/v1/memberships`)

### `POST /api/v1/memberships`
Create a customer membership with automatic atomic invoice generation.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Request Body**:
  ```json
  {
    "customerId": "6b06...",
    "planId": "6b06...",
    "branchId": "6b06...",
    "startDate": "2026-06-01T00:00:00.000Z",
    "customChargeIds": ["6b06..."],
    "discount": {
      "type": "FIXED",
      "value": 50000,
      "reason": "Promotional launch offer"
    },
    "idempotencyKey": "unique-client-key"
  }
  ```
- **Response**: `201 Created`

### `GET /api/v1/memberships`
List customer memberships with status, branch, customer, and date range filters.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER, ACCOUNTANT)`.

### `GET /api/v1/memberships/:id`
Get single customer membership details.

### `POST /api/v1/memberships/:id/renew`
Idempotently renew membership (extends from current end date if active, or from today if expired).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.

### `POST /api/v1/memberships/:id/hold`
Pause active membership with reason (`status: ON_HOLD`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

### `POST /api/v1/memberships/:id/reactivate`
Reactivate membership and automatically extend `endDate` by the exact number of days on hold.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

### `POST /api/v1/memberships/:id/cancel`
Cancel membership with audit reason.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

---

## 13. Invoice Engine Endpoints (`/api/v1/invoices`)

### `GET /api/v1/invoices`
List issued and void invoices with customer, date, status, and search filters.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`.

### `GET /api/v1/invoices/:id`
Get invoice details by ID with populated customer and membership references.

### `GET /api/v1/invoices/:id/render`
Render clean, print-ready, formatted HTML invoice for browser display or PDF export.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`.
- **Response**: `200 OK` (Content-Type: `text/html`)

### `POST /api/v1/invoices/:id/void`
Void an invoice with mandatory audit reason.
- **Middleware**: `requireRoles(OWNER, ADMIN, ACCOUNTANT)`.

---

## 14. Attendance & QR Endpoints (`/api/v1/attendance`)

### `POST /api/v1/attendance/qr/generate`
Generate cryptographically secure 32-byte QR code for a branch (revokes previous active QR).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "branchId": "string", "expiresInDays": 365 }`
- **Response**: `201 Created` with raw `qrToken`.

### `GET /api/v1/attendance/qr/active`
Get metadata of currently active QR for a branch (token hash only; raw token is not exposed).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Query Params**: `branchId`.

### `POST /api/v1/attendance/qr/rotate`
Rotate QR token immediately: revokes current active QR and provisions new 32-byte token.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "branchId": "string", "expiresInDays": 365 }`

### `POST /api/v1/attendance/qr/deactivate`
Deactivate/revoke active QR for a branch.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "branchId": "string" }`

### `POST /api/v1/attendance/check-in`
Customer check-in via QR scan and device geolocation.
- **Middleware**: `authenticate`, `resolveTenant`, `tenantStatusGuard`, `subscriptionGuard`.
- **Request Body**:
  ```json
  {
    "qrToken": "string",
    "branchId": "string (optional)",
    "latitude": 28.6139,
    "longitude": 77.2090,
    "accuracy": 15,
    "idempotencyKey": "string (optional)"
  }
  ```
- **Response**: `201 Created` with open attendance session.

### `POST /api/v1/attendance/check-out`
Customer check-out via QR scan or open session resolution.
- **Middleware**: `authenticate`, `resolveTenant`, `tenantStatusGuard`, `subscriptionGuard`.
- **Request Body**:
  ```json
  {
    "qrToken": "string (optional)",
    "attendanceId": "string (optional)",
    "latitude": 28.6139,
    "longitude": 77.2090,
    "accuracy": 15
  }
  ```
- **Response**: `200 OK` with closed attendance session and `durationMinutes`.

### `GET /api/v1/attendance/current`
Get live "currently inside" occupancy headcount and active attendee list.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER)`.
- **Query Params**: `branchId` (optional).

### `GET /api/v1/attendance/my-current`
Get currently open attendance session for authenticated customer.
- **Middleware**: `authenticate`, `resolveTenant`, `tenantStatusGuard`, `subscriptionGuard`.

### `GET /api/v1/attendance/my-history`
Get paginated attendance history for authenticated customer.
- **Middleware**: `authenticate`, `resolveTenant`, `tenantStatusGuard`, `subscriptionGuard`.
- **Query Params**: `page`, `limit`, `startDate`, `endDate`.

### `GET /api/v1/attendance`
Paginated staff attendance log search with filters.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER, ACCOUNTANT)`.
- **Query Params**: `page`, `limit`, `branchId`, `customerId`, `status`, `method`, `startDate`, `endDate`.

### `GET /api/v1/attendance/:id`
Get single attendance log details with customer and branch data.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER, ACCOUNTANT)`.

### `GET /api/v1/attendance/reports/summary`
Get aggregated attendance analytics (total sessions, distinct customers, avg duration, peak hours, daily distribution).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, ACCOUNTANT)`.
- **Query Params**: `branchId`, `startDate`, `endDate`.

### `GET /api/v1/customers/:id/attendance`
Get complete attendance history for specific customer.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, TRAINER)`.

### `POST /api/v1/attendance/manual`
Staff manual check-in entry for customer.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Request Body**:
  ```json
  {
    "customerId": "string",
    "branchId": "string",
    "checkInTime": "2026-11-26T10:00:00Z (optional)",
    "checkOutTime": "2026-11-26T11:00:00Z (optional)",
    "reason": "Card reader malfunction",
    "staffNotes": "Customer arrived with trainer"
  }
  ```

### `PATCH /api/v1/attendance/:id/manual-close`
Staff manual check-out of an open attendance session.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Request Body**: `{ "checkOutTime": "string (optional)", "reason": "Customer forgot to scan out" }`

### `PATCH /api/v1/attendance/:id/correct`
Correct attendance timestamps with mandatory audit reason.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "checkInTime": "string (optional)", "checkOutTime": "string (optional)", "reason": "string" }`

### `POST /api/v1/attendance/:id/void`
Void an attendance session with mandatory audit reason.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "reason": "Accidental duplicate manual entry" }`

---

## 9. Review, Feedback & Google Integration Endpoints

### Public Review Endpoints (`/api/v1/public/reviews`)

#### `GET /api/v1/public/reviews/:token`
Fetch public landing page details (branding, greetings, theme, Google review toggle) without requiring authentication.
- **Rate Limit**: Global API rate limit.
- **Path Param**: `token` (64-char hex string).
- **Response**: `{ success: true, data: { businessName, branchName, name, greeting, description, theme, publicReviewEnabled, googleReviewEnabled } }`

#### `POST /api/v1/public/reviews/:token/submit`
Submit customer feedback with unconditional Google Business Review invitation (STRICT ANTI-REVIEW GATING).
- **Rate Limit**: `publicReviewRateLimiter` (20 req / 15 min / IP).
- **Path Param**: `token` (64-char hex string).
- **Request Body**:
  ```json
  {
    "rating": 5,
    "feedbackText": "Great atmosphere and friendly staff",
    "tags": ["cleanliness", "staff"],
    "customerName": "Rohan Verma",
    "customerEmail": "rohan@example.com",
    "customerPhone": "+919876543210",
    "idempotencyKey": "uuid-v4-string"
  }
  ```
- **Response (201 Created / 200 Replayed)**:
  ```json
  {
    "success": true,
    "message": "Thank you for your feedback!",
    "data": {
      "success": true,
      "feedbackId": "string",
      "rating": 5,
      "googleReviewUrl": "https://g.page/r/.../review",
      "googleReviewInvitation": "We invite you to also share your review publicly on Google!"
    }
  }
  ```

---

### Staff Review & QR Management Endpoints (`/api/v1/reviews`)
*All staff review endpoints require: `authenticate`, `resolveTenant`, `tenantStatusGuard`, `subscriptionGuard`, `requireMembership`.*

#### `POST /api/v1/reviews/qr`
Create new Review QR code with branding and Google Review URL.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**:
  ```json
  {
    "name": "Reception Desk QR",
    "branchId": "string (optional)",
    "greeting": "How was your experience?",
    "description": "We value your honest feedback.",
    "googleReviewUrl": "https://g.page/r/.../review",
    "publicReviewEnabled": true,
    "theme": {
      "primaryColor": "#10B981",
      "backgroundColor": "#F0FDF4",
      "logoUrl": "https://..."
    }
  }
  ```
- **Response**: Returns `{ qr, rawToken }`. Note: `rawToken` is revealed ONLY upon creation.

#### `GET /api/v1/reviews/qr`
List all Review QRs for the tenant.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Query Params**: `branchId (optional)`.

#### `GET /api/v1/reviews/qr/:id`
Get single Review QR details.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.

#### `PATCH /api/v1/reviews/qr/:id`
Update Review QR settings, branding, or Google Review URL.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.

#### `POST /api/v1/reviews/qr/:id/rotate`
Rotate Review QR secret token, immediately invalidating old token.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Response**: Returns `{ qr, rawToken }`.

#### `POST /api/v1/reviews/qr/:id/deactivate`
Deactivate Review QR code, rejecting future public submissions.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "reason": "string (optional)" }`

#### `GET /api/v1/reviews`
List feedback with pagination and filters.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Query Params**: `page`, `limit`, `rating` (1-5), `status` (`NEW`, `UNDER_REVIEW`, `CONTACTED`, `RESOLVED`, `CLOSED`), `branchId`, `startDate`, `endDate`, `search`.

#### `GET /api/v1/reviews/:id`
Retrieve feedback details by ID with attached internal staff notes.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.

#### `PATCH /api/v1/reviews/:id/status`
Update feedback service recovery status.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Request Body**: `{ "status": "RESOLVED", "resolutionNotes": "string (optional)" }`

#### `POST /api/v1/reviews/:id/notes`
Add private internal staff note to feedback.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.
- **Request Body**: `{ "note": "Contacted member via phone, resolved issue" }`

#### `GET /api/v1/reviews/:id/notes`
List private internal staff notes for feedback.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`.

#### `GET /api/v1/reviews/analytics`
Retrieve aggregated review analytics and service recovery KPIs.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`.
- **Query Params**: `branchId (optional)`, `startDate (optional)`, `endDate (optional)`.
- **Response**:
  ```json
  {
    "totalCount": 42,
    "averageRating": 4.67,
    "ratingDistribution": { "1": 1, "2": 2, "3": 3, "4": 12, "5": 24 },
    "statusBreakdown": { "NEW": 5, "UNDER_REVIEW": 2, "CONTACTED": 3, "RESOLVED": 28, "CLOSED": 4 },
    "resolutionRatePercent": 76.19,
    "branchBreakdown": [{ "branchId": "string", "count": 25, "averageRating": 4.8 }],
    "dailyTrends": [{ "date": "2026-11-26", "count": 8, "averageRating": 4.75 }]
  }
  ```

---

## 7. Payment, Gateway, Receipts & Utility Billing Endpoints (`/api/v1/payments` & `/api/v1/meter-readings`)

### `POST /api/v1/payments/manual`
Record manual payment (cash, upi, bank transfer, card, cheque), allocate to invoice(s), update invoice balances, and issue receipt.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`
- **Request Body**:
  ```json
  {
    "customerId": "64d...",
    "totalAmount": 50000,
    "currency": "INR",
    "method": "CASH",
    "reference": "CASH-REC-101",
    "allocations": [
      { "invoiceId": "64e...", "amount": 50000 }
    ],
    "idempotencyKey": "uuid-v4-string"
  }
  ```
- **Response**: `201 Created` with `{ payment, receipt }`.

### `POST /api/v1/payments/order`
Create payment gateway order (Razorpay or Mock).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT, CUSTOMER)`
- **Request Body**: `{ "customerId": "64d...", "totalAmount": 45000, "provider": "RAZORPAY" }`
- **Response**: `201 Created` with `{ payment, order }`.

### `POST /api/v1/payments/verify`
Verify gateway signature and settle payment against invoice(s).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT, CUSTOMER)`
- **Request Body**: `{ "orderId": "order_xxx", "paymentId": "pay_xxx", "signature": "hex_sig" }`
- **Response**: `200 OK` with `{ payment, receipt }`.

### `POST /api/v1/payments/webhook`
Public webhook endpoint for gateway callbacks. Verifies HMAC signature against `req.rawBody`.
- **Headers**: `x-razorpay-signature`
- **Response**: `200 OK` with `{ "received": true }`.

### `POST /api/v1/payments/:id/refund`
Issue partial or full refund, reverse invoice paid amount, and cancel receipt on full refund.
- **Middleware**: `requireRoles(OWNER, ADMIN, ACCOUNTANT)`
- **Request Body**: `{ "amount": 25000, "reason": "Customer cancellation" }`
- **Response**: `200 OK` with updated payment.

### `GET /api/v1/payments`
List payments with multi-field filtering and pagination.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payments/:id/receipt`
Retrieve official payment receipt with immutable snapshots.
- **Middleware**: Staff & Customer (scoped)

### `POST /api/v1/payments/receipts/:id/cancel`
Cancel receipt with staff reason tracking.
- **Middleware**: `requireRoles(OWNER, ADMIN, ACCOUNTANT)`

### `GET /api/v1/payments/analytics`
Financial metrics: total collected, refunded, net collected, method breakdown, outstanding balance, and defaulters.
- **Middleware**: `requireRoles(OWNER, ADMIN, ACCOUNTANT)`

### `POST /api/v1/payments/reminders/run`
Trigger customer payment reminder evaluation manually.
- **Middleware**: `requireRoles(OWNER, ADMIN)`

### `POST /api/v1/meter-readings`
Record electricity sub-meter reading in draft status.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST)`
- **Request Body**:
  ```json
  {
    "customerId": "64d...",
    "meterIdentifier": "MTR-SUB-01",
    "previousReading": 1200,
    "currentReading": 1350,
    "ratePerUnitPaise": 800,
    "notes": "Desk 4 submeter"
  }
  ```

### `POST /api/v1/meter-readings/:id/confirm`
Confirm draft meter reading.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`

### `POST /api/v1/meter-readings/:id/invoice`
Convert confirmed meter reading into official customer invoice.
- **Middleware**: `requireRoles(OWNER, ADMIN, ACCOUNTANT)`

---

## Manual UPI Payment Collection & Verification Endpoints

### `GET /api/v1/payment-methods`
List configured tenant-default and branch-specific Manual UPI payment methods (`includeInactive`, `branchId`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payment-methods/:id`
Retrieve a single payment method configuration with a short-lived signed static QR view URL (when uploaded).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payment-methods/:id/static-qr`
Stream the private static UPI QR image for an authorized tenant user (`Cross-Origin-Resource-Policy: cross-origin`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `POST /api/v1/payment-methods`
Create a Manual UPI payment configuration for tenant default (`branchId: null`) or a specific branch (`branchId`). Supports `qrMode` (`DYNAMIC` | `STATIC` | `BOTH`) and `replaceExistingActive`.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`
- **Request Body**: `{ "branchId": null, "methodType": "MANUAL_UPI", "upiId": "gym@okaxis", "displayName": "ABC Fitness", "businessName": "ABC Fitness Centre", "qrMode": "DYNAMIC", "instructions": "...", "isActive": true, "replaceExistingActive": false }`

### `PATCH /api/v1/payment-methods/:id`
Update UPI VPA, display name, QR mode, instructions, branch scope, or active flag.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`

### `POST /api/v1/payment-methods/:id/qr-image`
Upload or replace a static UPI QR image (`multipart/form-data`, fields: `qrImage` / `file` / `image` / `screenshot`, PNG/JPEG/WebP up to `PAYMENT_PROOF_MAX_BYTES`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`

### `POST /api/v1/payment-methods/:id/deactivate`
Deactivate an existing Manual UPI payment method safely (historical snapshots on existing requests remain intact).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`

---

### `GET /api/v1/payment-requests`
List customer payment requests with status, branch, customer, invoice filters and pagination.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payment-requests/:id`
Retrieve payment request metadata and latest associated proofs.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `POST /api/v1/payment-requests`
Generate (or rotate) a secure SHA-256 hashed customer payment link for a payable invoice and optionally dispatch the Payment Request email (`{ "invoiceId", "branchId?", "sendEmail?", "rotateIfActive?", "expiresInHours?", "idempotencyKey?" }`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `POST /api/v1/payment-requests/:id/resend`
Resend the payment link email (`sendEmail`, `rotateToken`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `POST /api/v1/payment-requests/:id/cancel`
Cancel an unpaid payment request link (`CANCELLED`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER)`

---

### `GET /api/v1/payment-proofs`
List submitted customer payment proofs (`status`, `customerId`, `invoiceId`, `branchId`, `search`, `page`, `limit`) with summary counts (`pendingCount`, `underReviewCount`, `approvedCount`, `rejectedCount`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payment-proofs/:id`
Retrieve full proof details, invoice outstanding summary, and short-lived HMAC signed screenshot URL.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `GET /api/v1/payment-proofs/:id/screenshot`
Stream the stored payment proof image directly for authorized staff (`Cross-Origin-Resource-Policy: cross-origin`).
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, RECEPTIONIST, ACCOUNTANT)`

### `POST /api/v1/payment-proofs/:id/under-review`
Mark a submitted proof as `UNDER_REVIEW` with optional staff notes.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, ACCOUNTANT)`

### `POST /api/v1/payment-proofs/:id/approve`
Atomically verify and approve a proof (`verifiedAmountPaise` <= invoice outstanding paise, optional `utrReference`, `notes`, `idempotencyKey`), recording an official payment via `PaymentService.recordManualPayment` and updating invoice/request state. Supports partial payments.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, ACCOUNTANT)`

### `POST /api/v1/payment-proofs/:id/reject`
Reject a proof with mandatory `reason` (`min: 3`). Keeps the parent `CustomerPaymentRequest` active so the customer can resubmit corrected proof without losing the link.
- **Middleware**: `requireRoles(OWNER, ADMIN, MANAGER, ACCOUNTANT)`

---

### `GET /api/v1/public/payment/:token`
Public unauthenticated endpoint validating the SHA-256 hashed payment token and returning safe invoice totals, business/branch UPI details, NPCI `upi://pay` URI, short-lived signed static QR URL (if configured), current proof state, and rejection feedback. Rate-limited via `publicPaymentRateLimiter`.

### `POST /api/v1/public/payment/:token/proof`
Public multipart proof submission (`screenshot` file + optional `submittedAmountPaise`, `utrReference`, `customerNote`, `idempotencyKey`). Rate-limited via `publicPaymentProofUploadRateLimiter`.

### `POST /api/v1/public/payment/:token/proof/:proofId/resubmit`
Public multipart resubmission after a `REJECTED` proof. Rate-limited via `publicPaymentProofUploadRateLimiter`.

### `GET /api/v1/public/payment/media/:signedToken`
Serves private static QR or proof images via short-lived HMAC-SHA256 signed tokens (`MEDIA_SIGNED_URL_TTL_SECONDS`, `Cross-Origin-Resource-Policy: cross-origin`).


