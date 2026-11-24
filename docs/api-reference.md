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

### `POST /api/v1/super-admin/auth/login`
Requests OTP for platform Super Admin. Restricted to `SUPER_ADMIN_EMAIL`.
- **Request Body**: `{ "email": "superadmin@yourdomain.com" }`

### `POST /api/v1/super-admin/auth/verify-otp`
Verifies Super Admin OTP, issues platform access token.
- **Request Body**: `{ "email": "superadmin@yourdomain.com", "otp": "112233" }`

### `POST /api/v1/super-admin/tenants/:tenantId/suspend`
Suspends a business tenant with reason. Enforces strict audit persistence.
- **Headers**: `Authorization: Bearer <superAdminToken>`
- **Request Body**: `{ "reason": "Terms of service violation" }`

### `POST /api/v1/super-admin/tenants/:tenantId/reactivate`
Reactivates a suspended business tenant. Enforces strict audit persistence.
- **Headers**: `Authorization: Bearer <superAdminToken>`

---

## 5. Health & Observability Endpoints (`/health` & `/api/v1/health`)

- `GET /health` (or `/api/v1/health`): Overall health status.
- `GET /health/live`: Liveness probe (process responsiveness).
- `GET /health/ready`: Readiness probe (checks MongoDB connection pool status).
