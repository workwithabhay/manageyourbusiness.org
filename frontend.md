# 100Cr SaaS Platform — Frontend Integration Architecture & API Guide (`frontend.md`)

This guide is the authoritative, production-grade integration specification for connecting the frontend UI to the 100Cr Multi-Tenant SaaS Backend (Phases 1–7). Every route, header, parameter, payload, response envelope, and business rule documented here is derived directly from the verified backend implementation.

---

## 1. Global Integration Architecture & Standards

### 1.1 Environment Configuration & Base URLs

Configure your frontend environment variables (`.env.local` or `.env.production`):

```env
# API Base URL (Point to local backend dev server or production domain)
VITE_API_URL=http://localhost:5000
VITE_API_V1_URL=http://localhost:5000/api/v1

# Razorpay Key ID (For checkout popup initialization)
VITE_RAZORPAY_KEY_ID=rzp_test_YourTestKeyIdHere

# Public App Domain (For previewing public QR landing links)
VITE_PUBLIC_APP_URL=http://localhost:5173
```

---

### 1.2 Global Request & Response Envelopes

Every JSON API endpoint in the backend produces a consistent response envelope formatted by `ResponseUtil`.

#### Success Envelope (`HTTP 200 / 201`)
```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {
    /* Entity or payload */
  },
  "meta": {
    "requestId": "req_1732700000000_abc123",
    "timestamp": "2026-11-27T10:00:00.000Z",
    "pagination": {
      "page": 1,
      "pageSize": 20,
      "total": 142,
      "totalPages": 8
    }
  }
}
```

#### Error Envelope (`HTTP 400 / 401 / 403 / 404 / 409 / 422 / 429 / 500`)
```json
{
  "success": false,
  "message": "Detailed human-readable error description",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": [
      {
        "field": "phone",
        "message": "Phone number must be a valid 10-digit Indian mobile number"
      }
    ]
  },
  "meta": {
    "requestId": "req_1732700000000_err456",
    "timestamp": "2026-11-27T10:00:00.000Z"
  }
}
```

---

### 1.3 Core Conventions & Crucial Financial Rules

> [!IMPORTANT]
> **Financial Integer Rule (Paise vs Rupees)**
> The backend operates **exclusively in integer minor units (paise)** for all monetary calculations, storage, taxes, invoices, and payment gateways.
> - **Rule**: `1 INR = 100 paise`.
> - **Frontend Sending**: Multiply rupee inputs by 100: `Math.round(rupees * 100)`. Never send floating-point currency.
> - **Frontend Display**: Divide paise by 100: `(paise / 100).toFixed(2)` (e.g., `109900` paise = `₹1,099.00`).

> [!IMPORTANT]
> **Tenant & Branch Isolation Header (`x-tenant-id`)**
> - All protected staff endpoints enforce tenant isolation.
> - The authenticated user's JWT contains their default tenant/branch memberships.
> - If a staff member or admin manages multiple businesses or branches, the frontend **must send the `x-tenant-id` header** on every protected request.
> - Public endpoints (registration QR, review landing) resolve tenants automatically via the secure token in the URL. Never send `x-tenant-id` to public endpoints.

> [!IMPORTANT]
> **Date and Time Standard**
> - All timestamps transmitted to or from the backend must be ISO-8601 UTC strings (e.g., `2026-11-27T00:00:00.000Z`).
> - Local calendar date pickers must convert selected dates to ISO UTC strings before submitting.

> [!IMPORTANT]
> **Idempotency Keys (`Idempotency-Key`)**
> - Pass a unique UUIDv4 string in the `Idempotency-Key` header for financial or state-altering requests:
>   - Manual payment recording
>   - Razorpay payment verification
>   - Public form registrations
>   - Public review submissions
>   - Invoice voiding and refunds
> - Repeating the exact same request with the same idempotency key returns the cached successful response without duplicate transactions or double billing.

---

### 1.4 Production Axios Client Implementation

Create `src/api/client.ts` with automatic JWT access token attachment, token refresh queue on 401, active tenant header injection, and response unwrapping:

```typescript
import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

// Storage keys
const ACCESS_TOKEN_KEY = 'mbackend_access_token';
const ACTIVE_TENANT_KEY = 'mbackend_active_tenant_id';

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_V1_URL || 'http://localhost:5000/api/v1',
  withCredentials: true, // Crucial: Transmits HTTP-only refresh cookies
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

// Track refresh state to prevent infinite loops and race conditions
let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: unknown) => void;
}> = [];

const processQueue = (error: AxiosError | null) => {
  failedQueue.forEach((promise) => {
    if (error) {
      promise.reject(error);
    } else {
      promise.resolve();
    }
  });
  failedQueue = [];
};

// 1. Request Interceptor: Attach Access Token and Tenant Context
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    const token = localStorage.getItem(ACCESS_TOKEN_KEY);
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    const tenantId = localStorage.getItem(ACTIVE_TENANT_KEY);
    if (tenantId && config.headers) {
      config.headers['x-tenant-id'] = tenantId;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// 2. Response Interceptor: 401 Refresh Handling and Token Rotation
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };

    // Check if error is 401 Unauthorized and not already retrying
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      // If the 401 came from the refresh or login endpoint itself, force logout
      if (
        originalRequest.url?.includes('/auth/refresh') ||
        originalRequest.url?.includes('/auth/login') ||
        originalRequest.url?.includes('/super-admin/auth/refresh')
      ) {
        localStorage.removeItem(ACCESS_TOKEN_KEY);
        window.dispatchEvent(new Event('auth:unauthorized'));
        return Promise.reject(error);
      }

      if (isRefreshing) {
        // Queue parallel requests until refresh completes
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then(() => apiClient(originalRequest))
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      try {
        // Attempt silent refresh via HTTP-only cookie
        const refreshResponse = await axios.post(
          `${import.meta.env.VITE_API_V1_URL || 'http://localhost:5000/api/v1'}/auth/refresh`,
          {},
          { withCredentials: true }
        );

        const newAccessToken = refreshResponse.data.data.accessToken;
        localStorage.setItem(ACCESS_TOKEN_KEY, newAccessToken);

        apiClient.defaults.headers.common.Authorization = `Bearer ${newAccessToken}`;
        if (originalRequest.headers) {
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        }

        processQueue(null);
        return apiClient(originalRequest);
      } catch (refreshError) {
        processQueue(refreshError as AxiosError);
        localStorage.removeItem(ACCESS_TOKEN_KEY);
        window.dispatchEvent(new Event('auth:unauthorized'));
        return Promise.reject(refreshError);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);
```

---

## 2. Exhaustive API Reference by Module

The backend exposes **127 endpoints** across 18 distinct modules.

```
┌──────────────────────────────────────┬───────────────────────────────┬───────────┐
│ Module Name                          │ Mounted Base Route            │ Endpoints │
├──────────────────────────────────────┼───────────────────────────────┼───────────┤
│ 1. Health & Readiness                │ /health & /api/v1/health      │ 3         │
│ 2. Staff Authentication              │ /api/v1/auth                  │ 9         │
│ 3. Tenant & Business Profile         │ /api/v1/business              │ 3         │
│ 4. SaaS Subscription Management      │ /api/v1/subscriptions         │ 4         │
│ 5. Super Admin Platform Operations   │ /api/v1/super-admin           │ 16        │
│ 6. Customer Management               │ /api/v1/customers             │ 7         │
│ 7. Dynamic Registration Forms        │ /api/v1/registration-forms    │ 11        │
│ 8. Registration QR Codes             │ /api/v1/registration-qr       │ 2         │
│ 9. Public Registration Submission    │ /api/v1/public/registration   │ 2         │
│ 10. Membership Plans                 │ /api/v1/membership-plans      │ 6         │
│ 11. Custom Charges & Add-ons         │ /api/v1/custom-charges        │ 5         │
│ 12. Customer Memberships             │ /api/v1/memberships           │ 8         │
│ 13. Billing & Invoices               │ /api/v1/invoices              │ 4         │
│ 14. Attendance Management & QRs      │ /api/v1/attendance            │ 17        │
│ 15. Reviews & Feedback Triage        │ /api/v1/reviews               │ 12        │
│ 16. Public Review Landing & QR       │ /api/v1/public/reviews        │ 2         │
│ 17. Payments, Receipts & Gateways    │ /api/v1/payments              │ 11        │
│ 18. Electricity & Submetering        │ /api/v1/meter-readings        │ 5         │
└──────────────────────────────────────┴───────────────────────────────┴───────────┘
```

---

### Module 1: Health & System Diagnostics
Base Path: `/health` or `/api/v1/health`

#### 1. `GET /health` (or `/api/v1/health`)
- **Description**: Full system diagnostics, database connection status, memory consumption, and uptime.
- **Auth**: Public
- **Headers**: None
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "System is healthy",
  "data": {
    "status": "UP",
    "version": "1.0.0",
    "uptimeSeconds": 14205,
    "timestamp": "2026-11-27T10:00:00.000Z",
    "services": {
      "database": { "status": "CONNECTED", "latencyMs": 4 },
      "memory": { "heapUsedMB": 78, "rssMB": 124 }
    }
  }
}
```
- **Component**: Admin Status Widget / Dev Tools
- **Rules**: If `services.database.status !== 'CONNECTED'`, display an amber or red outage warning on login.

#### 2. `GET /health/live`
- **Description**: Kubernetes / Container liveness probe.
- **Auth**: Public | **Success (200 OK)**: `{ "status": "ok" }`

#### 3. `GET /health/ready`
- **Description**: Readiness check verifying MongoDB connection.
- **Auth**: Public | **Success (200 OK)**: `{ "ready": true }` | **Failure (503 Service Unavailable)**: `{ "ready": false }`

---

### Module 2: Staff Authentication & Session Lifecycle
Base Path: `/api/v1/auth`

#### 1. `POST /api/v1/auth/register`
- **Description**: Register a new Business Owner account and initialize tenant workspace.
- **Auth**: Public (Rate-limited: 5 requests / 15m)
- **Headers**: `Content-Type: application/json`
- **Request Body**:
```json
{
  "businessName": "Olympus Fitness Center",
  "firstName": "Vikram",
  "lastName": "Malhotra",
  "email": "vikram@olympusfitness.in",
  "phone": "9876543210",
  "password": "SecurePassword@123",
  "branchName": "Indiranagar Flagship"
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Registration successful. Please verify your email with the OTP sent.",
  "data": {
    "userId": "6740b2f...",
    "email": "vikram@olympusfitness.in",
    "emailVerified": false,
    "requiresEmailVerification": true
  }
}
```
- **Component**: `RegisterForm.tsx`
- **Rules**: Phone must be a valid 10-digit Indian mobile. Password requires minimum 8 characters with upper, lower, digit, and symbol.

#### 2. `POST /api/v1/auth/verify-email`
- **Description**: Verify owner email address using the 6-digit OTP.
- **Auth**: Public
- **Request Body**:
```json
{
  "email": "vikram@olympusfitness.in",
  "otp": "482910"
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Email verified successfully. You can now log in.",
  "data": {
    "emailVerified": true
  }
}
```
- **Component**: `EmailVerificationModal.tsx`

#### 3. `POST /api/v1/auth/login`
- **Description**: Authenticate with email and password. Returns access token OR initiates 2FA OTP.
- **Auth**: Public (Rate-limited: 5 attempts / 15m per IP/email)
- **Request Body**:
```json
{
  "email": "vikram@olympusfitness.in",
  "password": "SecurePassword@123"
}
```
- **Success Response (200 OK - When 2FA is required)**:
```json
{
  "success": true,
  "message": "OTP sent to your registered email / phone",
  "data": {
    "requiresOtp": true,
    "tempToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVC...",
    "expiresInSeconds": 300
  }
}
```
- **Success Response (200 OK - Direct Login if 2FA disabled)**:
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "accessToken": "eyJhbGciOi...",
    "user": {
      "id": "6740b2f...",
      "email": "vikram@olympusfitness.in",
      "firstName": "Vikram",
      "lastName": "Malhotra",
      "role": "OWNER"
    },
    "tenant": {
      "id": "6740b1a...",
      "name": "Olympus Fitness Center"
    }
  }
}
```
- **Component**: `LoginForm.tsx`
- **Rules**: If `requiresOtp: true`, store `tempToken` in component state and transition UI to the OTP input screen.

#### 4. `POST /api/v1/auth/verify-login-otp`
- **Description**: Complete login using the 6-digit OTP and `tempToken`.
- **Auth**: Public
- **Request Body**:
```json
{
  "tempToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVC...",
  "otp": "591024"
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Authentication successful",
  "data": {
    "accessToken": "eyJhbGciOi...",
    "user": {
      "id": "6740b2f...",
      "email": "vikram@olympusfitness.in",
      "firstName": "Vikram",
      "lastName": "Malhotra",
      "role": "OWNER"
    },
    "tenant": {
      "id": "6740b1a...",
      "name": "Olympus Fitness Center"
    }
  }
}
```
- **Component**: `LoginOtpModal.tsx`
- **Rules**: Stores `accessToken` in `localStorage` and receives HTTP-only `refreshToken` cookie.

#### 5. `POST /api/v1/auth/resend-otp`
- **Description**: Resend login 2FA OTP or email verification OTP.
- **Auth**: Public (Rate-limited: 1 request / 60s)
- **Request Body**:
```json
{
  "tempToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVC...",
  "type": "LOGIN_2FA"
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "New OTP has been sent successfully"
}
```
- **Component**: `ResendOtpButton.tsx` (Disable button for 60-second cooldown timer).

#### 6. `POST /api/v1/auth/refresh`
- **Description**: Silent access token renewal. Backend reads refresh token from HTTP-only cookie.
- **Auth**: Public (Cookie-authenticated)
- **Request Body**: `{}` (Empty body; optional `{ "refreshToken": "..." }` fallback)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Token refreshed",
  "data": {
    "accessToken": "eyJhbGciOi..."
  }
}
```

#### 7. `POST /api/v1/auth/logout`
- **Description**: Revoke current session and clear HTTP-only refresh cookie.
- **Auth**: Bearer `<accessToken>`
- **Request Body**: None
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Logged out successfully"
}
```
- **Component**: User profile dropdown -> "Sign Out". Clear `localStorage` and redirect to `/login`.

#### 8. `POST /api/v1/auth/logout-all`
- **Description**: Invalidate all active user sessions across all browsers/devices.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**: `{ "success": true, "message": "All sessions terminated" }`

#### 9. `GET /api/v1/auth/me`
- **Description**: Fetch profile of currently authenticated staff member.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "id": "6740b2f...",
    "email": "vikram@olympusfitness.in",
    "firstName": "Vikram",
    "lastName": "Malhotra",
    "phone": "9876543210",
    "isEmailVerified": true,
    "lastLoginAt": "2026-11-27T08:15:00.000Z"
  }
}
```

---

### Module 3: Business Context & Tenant Settings
Base Path: `/api/v1/business`

#### 1. `GET /api/v1/business/context`
- **Description**: Resolves active tenant status, accessible branches, user role, and subscription state.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "tenant": {
      "id": "6740b1a...",
      "name": "Olympus Fitness Center",
      "slug": "olympus-fitness",
      "status": "ACTIVE"
    },
    "membership": {
      "role": "OWNER",
      "assignedBranches": ["6740b3c..."]
    },
    "branches": [
      {
        "id": "6740b3c...",
        "name": "Indiranagar Flagship",
        "code": "BLR-IND-01",
        "isPrimary": true
      }
    ],
    "subscription": {
      "status": "ACTIVE",
      "planCode": "ENTERPRISE",
      "features": ["ADVANCED_ANALYTICS", "WHATSAPP_AUTOMATION", "SUBMETERING"],
      "expiresAt": "2027-11-27T00:00:00.000Z"
    }
  }
}
```
- **Component**: `TenantContextProvider.tsx` / Top Navigation Bar
- **Rules**: If `tenant.status === 'SUSPENDED'`, frontend must route user to an account suspended page.

#### 2. `GET /api/v1/business/profile`
- **Description**: Fetch detailed business settings, address, tax configuration, and branding.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "name": "Olympus Fitness Center",
    "legalName": "Olympus Fitness PVT LTD",
    "gstin": "29AAAAA0000A1Z5",
    "email": "support@olympusfitness.in",
    "phone": "9876543210",
    "address": {
      "street": "100ft Road, HAL 2nd Stage",
      "city": "Bengaluru",
      "state": "Karnataka",
      "postalCode": "560038",
      "country": "IN"
    },
    "branding": {
      "logoUrl": "https://cdn.olympus.in/logo.png",
      "primaryColor": "#1E40AF"
    },
    "settings": {
      "currency": "INR",
      "timezone": "Asia/Kolkata",
      "invoicePrefix": "OLY"
    }
  }
}
```
- **Component**: `SettingsBusinessProfile.tsx`

#### 3. `PATCH /api/v1/business/profile`
- **Description**: Update company details, address, or branding.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Request Body**:
```json
{
  "legalName": "Olympus Fitness PVT LTD",
  "gstin": "29AAAAA0000A1Z5",
  "phone": "9876543210",
  "branding": {
    "logoUrl": "https://cdn.olympus.in/new-logo.png",
    "primaryColor": "#2563EB"
  }
}
```
- **Success Response (200 OK)**: `{ "success": true, "message": "Business profile updated", "data": { ... } }`

---

### Module 4: SaaS Platform Subscriptions
Base Path: `/api/v1/subscriptions`

#### 1. `GET /api/v1/subscriptions/plans`
- **Description**: Public catalog of available SaaS tiers for business owners.
- **Auth**: Public or Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "plan_starter",
      "name": "Starter",
      "code": "STARTER",
      "monthlyPrice": 199900,
      "annualPrice": 1999000,
      "maxBranches": 1,
      "maxCustomers": 250,
      "features": ["BASIC_BILLING", "ATTENDANCE_QR"]
    },
    {
      "id": "plan_pro",
      "name": "Professional",
      "code": "PRO",
      "monthlyPrice": 499900,
      "annualPrice": 4999000,
      "maxBranches": 3,
      "maxCustomers": 1000,
      "features": ["BASIC_BILLING", "ATTENDANCE_QR", "REVIEWS_GATEWAY", "SUBMETERING"]
    }
  ]
}
```
- **Component**: `SubscriptionPlansModal.tsx`

#### 2. `GET /api/v1/subscriptions/current`
- **Description**: Get active plan details, expiration date, and usage limits.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "planId": "plan_pro",
    "status": "ACTIVE",
    "currentPeriodStart": "2026-11-01T00:00:00.000Z",
    "currentPeriodEnd": "2027-11-01T00:00:00.000Z",
    "billingCycle": "ANNUAL",
    "limits": {
      "customersUsed": 182,
      "customersMax": 1000,
      "branchesUsed": 1,
      "branchesMax": 3
    }
  }
}
```

#### 3. `GET /api/v1/subscriptions/history`
- **Description**: Audit trail of subscription invoices and tier renewals.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "data": [ ... ] }`

#### 4. `POST /api/v1/subscriptions/checkout-intent`
- **Description**: Generate Razorpay order for upgrading/renewing the SaaS subscription.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`)
- **Request Body**:
```json
{
  "planId": "plan_pro"
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "orderId": "order_SaasUpgrade9921",
    "amount": 4999000,
    "currency": "INR",
    "keyId": "rzp_live_abc123"
  }
}
```

---

### Module 5: Customer Management
Base Path: `/api/v1/customers`

#### 1. `GET /api/v1/customers`
- **Description**: List customers with server-side pagination, text search, branch filter, and membership status.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`)
- **Query Parameters**:
  - `page`: `number` (Default: `1`)
  - `pageSize`: `number` (Default: `20`, Max: `100`)
  - `search`: `string` (Searches across `firstName`, `lastName`, `phone`, `email`)
  - `status`: `ACTIVE | INACTIVE | BLOCKED`
  - `branchId`: `string` (Branch ObjectId)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "6740c001...",
      "firstName": "Aditi",
      "lastName": "Sharma",
      "phone": "9845012345",
      "email": "aditi.sharma@example.com",
      "gender": "FEMALE",
      "status": "ACTIVE",
      "outstandingBalance": 0,
      "activeMembership": {
        "id": "6740d12...",
        "planName": "Annual Gold Gym",
        "endDate": "2027-11-20T00:00:00.000Z",
        "status": "ACTIVE"
      },
      "createdAt": "2026-11-20T11:00:00.000Z"
    }
  ],
  "meta": {
    "pagination": { "page": 1, "pageSize": 20, "total": 482, "totalPages": 25 }
  }
}
```
- **Component**: `CustomerTable.tsx`

#### 2. `GET /api/v1/customers/:id`
- **Description**: Detailed customer profile, emergency contact, active memberships, and balance.
- **Auth**: Bearer `<accessToken>`
- **Path Param**: `id` = Customer ObjectId
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "id": "6740c001...",
    "firstName": "Aditi",
    "lastName": "Sharma",
    "phone": "9845012345",
    "email": "aditi.sharma@example.com",
    "gender": "FEMALE",
    "dob": "1995-04-12T00:00:00.000Z",
    "address": {
      "street": "42 Indiranagar 12th Main",
      "city": "Bengaluru",
      "postalCode": "560038"
    },
    "emergencyContact": {
      "name": "Rajesh Sharma",
      "phone": "9845099999",
      "relationship": "Spouse"
    },
    "branchId": "6740b3c...",
    "status": "ACTIVE",
    "outstandingBalance": 0,
    "memberships": [ ... ],
    "invoices": [ ... ]
  }
}
```
- **Component**: `CustomerProfileView.tsx`

#### 3. `GET /api/v1/customers/:id/attendance`
- **Description**: Retrieve attendance logs for a specific customer.
- **Auth**: Bearer `<accessToken>`
- **Query Parameters**: `page`, `pageSize`, `startDate`, `endDate`
- **Success Response (200 OK)**: `{ "success": true, "data": [ ... ], "meta": { "pagination": { ... } } }`

#### 4. `POST /api/v1/customers`
- **Description**: Create a new customer record.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "firstName": "Aditi",
  "lastName": "Sharma",
  "phone": "9845012345",
  "email": "aditi.sharma@example.com",
  "gender": "FEMALE",
  "dob": "1995-04-12T00:00:00.000Z",
  "branchId": "6740b3c...",
  "address": {
    "street": "42 Indiranagar 12th Main",
    "city": "Bengaluru",
    "postalCode": "560038"
  },
  "emergencyContact": {
    "name": "Rajesh Sharma",
    "phone": "9845099999",
    "relationship": "Spouse"
  }
}
```
- **Success Response (201 Created)**: `{ "success": true, "message": "Customer created successfully", "data": { "id": "6740c001..." } }`
- **Errors**: `409 Conflict` if phone number already registered within this tenant.

#### 5. `PUT /api/v1/customers/:id`
- **Description**: Update an existing customer's contact details or emergency contact.
- **Auth**: Bearer `<accessToken>` | **Path Param**: `id` | **Success (200 OK)**: `{ "success": true, "data": { ... } }`

#### 6. `PATCH /api/v1/customers/:id/status`
- **Description**: Change customer lifecycle status (`ACTIVE`, `INACTIVE`, `BLOCKED`).
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**:
```json
{
  "status": "BLOCKED"
}
```
- **Success Response (200 OK)**: `{ "success": true, "message": "Status updated successfully" }`

#### 7. `DELETE /api/v1/customers/:id`
- **Description**: Soft-archive customer record.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Success Response (200 OK)**: `{ "success": true, "message": "Customer archived successfully" }`

---

### Module 6: Dynamic Registration Forms & Public QR
Base Paths: `/api/v1/registration-forms`, `/api/v1/registration-qr`, `/api/v1/public/registration`

#### 1. `GET /api/v1/registration-forms/active`
- **Description**: Get the currently active public customer registration form schema.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "id": "6740e1...",
    "title": "Gym Membership Registration",
    "version": 2,
    "isActive": true,
    "fields": [
      {
        "id": "field_name",
        "name": "fullName",
        "label": "Full Name",
        "type": "TEXT",
        "required": true
      },
      {
        "id": "field_phone",
        "name": "phone",
        "label": "Mobile Number",
        "type": "PHONE",
        "required": true
      },
      {
        "id": "field_goal",
        "name": "fitnessGoal",
        "label": "Primary Fitness Goal",
        "type": "SELECT",
        "required": false,
        "options": ["Weight Loss", "Muscle Gain", "Endurance", "Flexibility"]
      }
    ]
  }
}
```
- **Component**: `FormBuilder.tsx`

#### 2. `GET /api/v1/registration-forms`
- **Description**: List all draft, published, and archived forms.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "data": [ ... ] }`

#### 3. `POST /api/v1/registration-forms`
- **Description**: Create a new dynamic form definition.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Request Body**:
```json
{
  "title": "Summer Camp Registration 2027",
  "description": "Registration for youth sports conditioning",
  "fields": [
    { "name": "studentName", "label": "Student Name", "type": "TEXT", "required": true },
    { "name": "parentPhone", "label": "Parent Phone", "type": "PHONE", "required": true }
  ]
}
```
- **Success Response (201 Created)**: `{ "success": true, "data": { "id": "6740e2..." } }`

#### 4. `POST /api/v1/registration-forms/:id/publish`
- **Description**: Publish a form draft, generating an immutable version number.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "message": "Form published" }`

#### 5. `POST /api/v1/registration-forms/:id/activate`
- **Description**: Set published form as the active tenant registration form.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "message": "Form activated" }`

#### 6. `GET /api/v1/registration-qr`
- **Description**: Retrieve active registration QR code token, landing URL, and SVG/PNG payload.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "token": "reg_tok_9918237192837",
    "publicUrl": "http://localhost:5173/register/reg_tok_9918237192837",
    "qrDataUrl": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...",
    "expiresAt": "2026-12-27T10:00:00.000Z"
  }
}
```
- **Component**: `RegistrationQrModal.tsx`

#### 7. `POST /api/v1/registration-qr/rotate`
- **Description**: Rotate registration token immediately (invalidates old printed QR codes).
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Success Response (200 OK)**: `{ "success": true, "message": "QR rotated successfully", "data": { ... } }`

#### 8. `GET /api/v1/public/registration/:token`
- **Description**: Public endpoint to fetch form fields and business branding for prospective customers.
- **Auth**: Public (No auth headers required)
- **Path Param**: `token` = Public registration token
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "businessName": "Olympus Fitness Center",
    "branchName": "Indiranagar Flagship",
    "logoUrl": "https://cdn.olympus.in/logo.png",
    "primaryColor": "#1E40AF",
    "form": {
      "title": "Gym Membership Registration",
      "fields": [ ... ]
    }
  }
}
```
- **Component**: `PublicRegistrationPage.tsx` (External customer-facing page).

#### 9. `POST /api/v1/public/registration/:token/submit`
- **Description**: Submit customer registration responses from the public QR landing page.
- **Auth**: Public (Rate-limited: 10 requests / 10m per IP)
- **Headers**: `Idempotency-Key: <uuid-v4>` (Recommended)
- **Request Body**:
```json
{
  "responses": {
    "fullName": "Siddharth Verma",
    "phone": "9876540000",
    "fitnessGoal": "Muscle Gain"
  }
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Thank you! Your registration has been received.",
  "data": {
    "customerId": "6740f99...",
    "status": "PENDING_ONBOARDING"
  }
}
```

---

### Module 7: Membership Plans & Custom Charges
Base Paths: `/api/v1/membership-plans`, `/api/v1/custom-charges`

#### 1. `GET /api/v1/membership-plans`
- **Description**: List membership catalog with pricing, duration, and status.
- **Auth**: Bearer `<accessToken>` (All operational roles)
- **Query Parameters**: `page`, `pageSize`, `status` (`ACTIVE | INACTIVE | ARCHIVED`), `branchId`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "6740d12...",
      "name": "Annual Gold Gym",
      "code": "GYM-GOLD-12M",
      "description": "Full access to cardio, strength, and steam room",
      "duration": 12,
      "durationUnit": "MONTHS",
      "price": 1800000,
      "registrationFee": 100000,
      "taxRate": 18,
      "status": "ACTIVE",
      "branchId": null
    }
  ]
}
```
- **Component**: `MembershipPlansList.tsx`
- **Financial Note**: Price `1800000` = ₹18,000.00. Registration Fee `100000` = ₹1,000.00.

#### 2. `POST /api/v1/membership-plans`
- **Description**: Create a new membership plan.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Request Body**:
```json
{
  "name": "Quarterly Strength",
  "code": "STR-3M",
  "duration": 3,
  "durationUnit": "MONTHS",
  "price": 600000,
  "registrationFee": 50000,
  "taxRate": 18,
  "branchId": "6740b3c..."
}
```
- **Success Response (201 Created)**: `{ "success": true, "data": { "id": "6740d15..." } }`

#### 3. `GET /api/v1/custom-charges`
- **Description**: List add-on charges (e.g., Locker Rental, Personal Training, Towel Service).
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "6740e01...",
      "name": "Annual Locker Rental",
      "code": "LOCKER-12M",
      "amount": 250000,
      "taxRate": 18,
      "status": "ACTIVE"
    }
  ]
}
```

#### 4. `POST /api/v1/custom-charges`
- **Description**: Create a new custom charge.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Request Body**:
```json
{
  "name": "Personal Training (10 Sessions)",
  "code": "PT-10",
  "amount": 800000,
  "taxRate": 18
}
```
- **Success Response (201 Created)**: `{ "success": true, "data": { "id": "6740e05..." } }`

---

### Module 8: Customer Memberships & Subscriptions
Base Path: `/api/v1/memberships`

#### 1. `POST /api/v1/memberships`
- **Description**: Enroll a customer into a membership plan. Automatically generates the first official invoice!
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "customerId": "6740c001...",
  "planId": "6740d12...",
  "branchId": "6740b3c...",
  "startDate": "2026-12-01T00:00:00.000Z",
  "customDiscount": 100000,
  "customPrice": null,
  "customCharges": [
    {
      "chargeId": "6740e01...",
      "quantity": 1
    }
  ]
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Customer membership created successfully",
  "data": {
    "membership": {
      "id": "6740f10...",
      "customerId": "6740c001...",
      "planId": "6740d12...",
      "startDate": "2026-12-01T00:00:00.000Z",
      "endDate": "2027-12-01T00:00:00.000Z",
      "status": "ACTIVE"
    },
    "invoice": {
      "id": "6740f11...",
      "invoiceNumber": "OLY-2026-0001",
      "totalAmount": 2242000,
      "outstandingBalance": 2242000,
      "status": "ISSUED"
    }
  }
}
```
- **Component**: `MembershipEnrollmentModal.tsx`
- **UX Flow**: Immediately after this call succeeds, prompt the staff member: *"Enrollment complete. Collect payment now?"* Open `PaymentModal.tsx` passing `invoice.id`.

#### 2. `POST /api/v1/memberships/:id/renew`
- **Description**: Renew an expiring or expired membership. Generates renewal invoice.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "planId": "6740d12...",
  "startDate": "2027-12-01T00:00:00.000Z",
  "customDiscount": 0
}
```
- **Success Response (200 OK)**: Returns updated membership and new renewal invoice.

#### 3. `POST /api/v1/memberships/:id/hold`
- **Description**: Place membership on freeze/pause (e.g. medical or travel). Extends expiry date.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**:
```json
{
  "startDate": "2027-02-01T00:00:00.000Z",
  "endDate": "2027-02-28T00:00:00.000Z",
  "reason": "Customer travel abroad"
}
```
- **Success Response (200 OK)**: `{ "success": true, "message": "Membership put on hold" }`

#### 4. `POST /api/v1/memberships/:id/reactivate`
- **Description**: Unfreeze a paused membership early.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "message": "Membership reactivated" }`

#### 5. `POST /api/v1/memberships/:id/cancel`
- **Description**: Terminate membership prematurely.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**:
```json
{
  "cancellationReason": "Relocated to another city",
  "refundRequested": false
}
```

---

### Module 9: Invoices & Financial Documents
Base Path: `/api/v1/invoices`

#### 1. `GET /api/v1/invoices`
- **Description**: Filterable list of all customer invoices with balances, statuses, and customer names.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`)
- **Query Parameters**:
  - `page`, `pageSize`
  - `customerId`: Filter by customer
  - `status`: `DRAFT | ISSUED | PARTIALLY_PAID | PAID | VOID | OVERDUE`
  - `startDate`, `endDate`: ISO range
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "6740f11...",
      "invoiceNumber": "OLY-2026-0001",
      "customerName": "Aditi Sharma",
      "customerPhone": "9845012345",
      "issueDate": "2026-11-20T11:05:00.000Z",
      "dueDate": "2026-11-27T00:00:00.000Z",
      "subtotal": 1900000,
      "taxAmount": 342000,
      "totalAmount": 2242000,
      "paidAmount": 0,
      "outstandingBalance": 2242000,
      "status": "ISSUED"
    }
  ]
}
```
- **Component**: `InvoiceListView.tsx`

#### 2. `GET /api/v1/invoices/:id`
- **Description**: Full invoice detail including line items, tax breakdown, and allocated payment history.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "id": "6740f11...",
    "invoiceNumber": "OLY-2026-0001",
    "status": "ISSUED",
    "customer": {
      "id": "6740c001...",
      "name": "Aditi Sharma",
      "phone": "9845012345",
      "email": "aditi.sharma@example.com"
    },
    "lineItems": [
      {
        "description": "Annual Gold Gym Membership",
        "quantity": 1,
        "unitPrice": 1800000,
        "taxRate": 18,
        "total": 1800000
      },
      {
        "description": "Locker Rental (Annual)",
        "quantity": 1,
        "unitPrice": 250000,
        "taxRate": 18,
        "total": 250000
      }
    ],
    "subtotal": 2050000,
    "discount": 100000,
    "taxableAmount": 1950000,
    "taxAmount": 351000,
    "totalAmount": 2301000,
    "paidAmount": 1000000,
    "outstandingBalance": 1301000,
    "payments": [
      {
        "paymentId": "6741a01...",
        "receiptNumber": "REC-2026-0001",
        "amount": 1000000,
        "method": "UPI",
        "paidAt": "2026-11-20T11:15:00.000Z"
      }
    ]
  }
}
```
- **Component**: `InvoiceDetailModal.tsx`

#### 3. `GET /api/v1/invoices/:id/render`
- **Description**: Returns HTML document representation of invoice for printing or PDF export.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**: Returns HTML string or renderable JSON payload.
- **Component**: `InvoicePrintPreview.tsx`

#### 4. `POST /api/v1/invoices/:id/void`
- **Description**: Void an invoice (only if unallocated or fully refunded).
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `ACCOUNTANT`)
- **Request Body**:
```json
{
  "reason": "Created duplicate invoice by mistake"
}
```
- **Success Response (200 OK)**: `{ "success": true, "message": "Invoice voided successfully" }`

---

### Module 10: Payments, Gateway & Defaulter Automation
Base Path: `/api/v1/payments`

#### 1. `POST /api/v1/payments/manual`
- **Description**: Record offline cash, POS card, cheque, or direct UPI transfer against an invoice.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT`)
- **Headers**: `Idempotency-Key: <uuid-v4>`
- **Request Body**:
```json
{
  "invoiceId": "6740f11...",
  "amount": 1301000,
  "method": "UPI",
  "reference": "UPI/239102931/OKAXIS",
  "notes": "Paid at front desk via QR standee"
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Payment recorded successfully",
  "data": {
    "payment": {
      "id": "6741a02...",
      "amount": 1301000,
      "method": "UPI",
      "status": "SUCCESS"
    },
    "receipt": {
      "id": "6741a03...",
      "receiptNumber": "REC-2026-0002",
      "issuedAt": "2026-11-27T10:15:00.000Z"
    },
    "invoice": {
      "id": "6740f11...",
      "paidAmount": 2301000,
      "outstandingBalance": 0,
      "status": "PAID"
    }
  }
}
```
- **Component**: `RecordPaymentModal.tsx`
- **Allowed Methods**: `CASH`, `UPI`, `CARD`, `BANK_TRANSFER`, `CHEQUE`

#### 2. `POST /api/v1/payments/order`
- **Description**: Step 1 of Online Gateway Checkout. Creates a server-verified Razorpay Order ID.
- **Auth**: Bearer `<accessToken>` (Staff or Customer)
- **Request Body**:
```json
{
  "invoiceId": "6740f11...",
  "amount": 1301000
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "orderId": "order_RZP99281723",
    "amount": 1301000,
    "currency": "INR",
    "keyId": "rzp_test_abc123",
    "businessName": "Olympus Fitness Center",
    "customer": {
      "name": "Aditi Sharma",
      "email": "aditi.sharma@example.com",
      "phone": "9845012345"
    }
  }
}
```
- **Component**: `RazorpayCheckoutButton.tsx`

#### 3. `POST /api/v1/payments/verify`
- **Description**: Step 2 of Online Gateway Checkout. Cryptographically verifies Razorpay signature, credits invoice, and issues receipt.
- **Auth**: Bearer `<accessToken>`
- **Headers**: `Idempotency-Key: <uuid-v4>`
- **Request Body**:
```json
{
  "razorpayOrderId": "order_RZP99281723",
  "razorpayPaymentId": "pay_RZP88192837",
  "razorpaySignature": "4a71c829e1f..."
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Payment verified and recorded successfully",
  "data": {
    "paymentId": "6741b05...",
    "receiptNumber": "REC-2026-0003",
    "invoiceStatus": "PAID"
  }
}
```

#### 4. `GET /api/v1/payments`
- **Description**: Filterable payment ledger list.
- **Auth**: Bearer `<accessToken>`
- **Query Parameters**: `page`, `pageSize`, `method`, `status`, `startDate`, `endDate`
- **Success Response (200 OK)**: `{ "success": true, "data": [ ... ], "meta": { "pagination": { ... } } }`

#### 5. `GET /api/v1/payments/:id/receipt`
- **Description**: Fetch or render payment receipt with sequential `REC-YYYY-XXXX` numbering.
- **Auth**: Bearer `<accessToken>`
- **Success Response (200 OK)**: Returns receipt detail object with tenant branding, GSTIN, and amount paid.
- **Component**: `ReceiptModal.tsx`

#### 6. `POST /api/v1/payments/receipts/:id/cancel`
- **Description**: Cancel a payment receipt due to bounced cheque or chargeback error.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `ACCOUNTANT`)
- **Request Body**:
```json
{
  "reason": "Cheque bounced by customer bank"
}
```

#### 7. `POST /api/v1/payments/:id/refund`
- **Description**: Process full or partial refund. Restores invoice outstanding balance!
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `ACCOUNTANT`)
- **Request Body**:
```json
{
  "amount": 500000,
  "reason": "Customer cancelled locker rental within 7 days"
}
```
- **Success Response (200 OK)**: `{ "success": true, "message": "Refund processed successfully" }`

#### 8. `GET /api/v1/payments/analytics`
- **Description**: Financial dashboard analytics (Total revenue, monthly collections, defaulters count, overdue amount).
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `ACCOUNTANT`)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "totalCollected": 48290000,
    "overdueAmount": 3400000,
    "defaulterCount": 14,
    "collectionByMethod": {
      "UPI": 28400000,
      "CARD": 12000000,
      "CASH": 7890000
    }
  }
}
```
- **Component**: `FinanceDashboardOverview.tsx`

#### 9. `POST /api/v1/payments/reminders/run`
- **Description**: Manually trigger payment reminder job for overdue invoices.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`)
- **Success Response (200 OK)**: `{ "success": true, "message": "Reminder batch triggered for 14 overdue invoices" }`

---

### Module 11: Attendance & Live Headcount
Base Path: `/api/v1/attendance`

#### 1. `POST /api/v1/attendance/check-in`
- **Description**: Customer or staff check-in. Supports QR scan token or explicit customer ID.
- **Auth**: Bearer `<accessToken>` (Customer or Staff)
- **Request Body**:
```json
{
  "qrToken": "att_tok_192837192837",
  "method": "QR_SCAN"
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Checked in successfully",
  "data": {
    "attendanceId": "6742a01...",
    "checkInTime": "2026-11-27T10:14:22.000Z",
    "customer": {
      "id": "6740c001...",
      "name": "Aditi Sharma"
    }
  }
}
```
- **Component**: `AttendanceScannerModal.tsx`

#### 2. `POST /api/v1/attendance/check-out`
- **Description**: Record check-out timestamp.
- **Auth**: Bearer `<accessToken>`
- **Request Body**:
```json
{
  "attendanceId": "6742a01..."
}
```
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "message": "Checked out successfully",
  "data": {
    "attendanceId": "6742a01...",
    "checkOutTime": "2026-11-27T11:45:10.000Z",
    "durationMinutes": 91
  }
}
```

#### 3. `GET /api/v1/attendance/current`
- **Description**: Live headcount of customers currently inside the facility (open sessions).
- **Auth**: Bearer `<accessToken>` (All staff roles)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "liveCount": 24,
    "activeSessions": [
      {
        "id": "6742a01...",
        "customerName": "Aditi Sharma",
        "customerPhone": "9845012345",
        "checkInTime": "2026-11-27T10:14:22.000Z",
        "durationMinutes": 45
      }
    ]
  }
}
```
- **Component**: `LiveAttendanceMonitor.tsx`

#### 4. `POST /api/v1/attendance/manual`
- **Description**: Receptionist/Admin manual check-in when customer forgot phone. Reason is REQUIRED.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "customerId": "6740c001...",
  "branchId": "6740b3c...",
  "checkInTime": "2026-11-27T09:30:00.000Z",
  "reason": "Customer phone battery discharged at entry gate"
}
```
- **Success Response (201 Created)**: `{ "success": true, "message": "Manual attendance recorded" }`

#### 5. `PATCH /api/v1/attendance/:id/manual-close`
- **Description**: Force close an open session where customer forgot to scan out.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "checkOutTime": "2026-11-27T12:00:00.000Z",
  "reason": "Customer forgot to scan out before leaving"
}
```

#### 6. `PATCH /api/v1/attendance/:id/correct`
- **Description**: Correct erroneously logged entry/exit times.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**:
```json
{
  "checkInTime": "2026-11-27T09:45:00.000Z",
  "checkOutTime": "2026-11-27T11:15:00.000Z",
  "reason": "Entry turnstile gate recorded delayed timestamp"
}
```

#### 7. `POST /api/v1/attendance/:id/void`
- **Description**: Invalidate an accidental duplicate attendance record.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**:
```json
{
  "reason": "Accidental double tap on reader"
}
```

#### 8. `GET /api/v1/attendance/qr` & `POST /api/v1/attendance/qr/rotate`
- **Description**: Fetch or rotate the live attendance kiosk QR code.
- **Auth**: Bearer `<accessToken>`
- **Component**: `AttendanceKioskDisplay.tsx` (Auto-refreshes every 60 seconds).

---

### Module 12: Customer Reviews, Feedback & Google Integration
Base Paths: `/api/v1/reviews`, `/api/v1/public/reviews`

> [!CAUTION]
> **Anti-Review Gating Guarantee (Phase 5 Architecture)**
> The platform strictly complies with Google Business Review and consumer protection policies.
> **All rating levels (1 star through 5 stars) receive the identical Google Review URL.**
> The frontend **must never suppress, hide, or delay** the Google Review invitation button for low ratings (1–3 stars). Negative feedback enters the internal service recovery queue while still giving the user direct access to review on Google.

#### 1. `GET /api/v1/public/reviews/:token`
- **Description**: Public review landing page fetch.
- **Auth**: Public
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "businessName": "Olympus Fitness Center",
    "branchName": "Indiranagar Flagship",
    "logoUrl": "https://cdn.olympus.in/logo.png",
    "promptText": "How was your workout session today?",
    "googleReviewUrl": "https://g.page/r/Cb921823/review"
  }
}
```
- **Component**: `PublicReviewLandingPage.tsx`

#### 2. `POST /api/v1/public/reviews/:token/submit`
- **Description**: Submit customer rating and sentiment.
- **Auth**: Public (Rate-limited: 10 requests / 15m)
- **Headers**: `Idempotency-Key: <uuid-v4>`
- **Request Body**:
```json
{
  "rating": 5,
  "feedbackText": "Great trainers and spotless clean locker rooms!",
  "customerName": "Siddharth Verma",
  "customerPhone": "9876540000",
  "isAnonymous": false
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Thank you for your feedback!",
  "data": {
    "feedbackId": "6743b01...",
    "googleReviewUrl": "https://g.page/r/Cb921823/review"
  }
}
```
- **Frontend Action**: On response, display: *"Thank you! Would you like to share your review on Google?"* with a primary button linking to `data.googleReviewUrl`.

#### 3. `GET /api/v1/reviews` (List Feedback)
- **Description**: Staff triage queue for customer ratings, sentiment analysis, and resolution.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Query Parameters**: `rating`, `status` (`NEW | IN_REVIEW | RESOLVED | DISMISSED`), `sentiment` (`POSITIVE | NEUTRAL | NEGATIVE`)
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": [
    {
      "id": "6743b01...",
      "rating": 2,
      "feedbackText": "AC in cardio area was not working this morning.",
      "customerName": "Aditi Sharma",
      "customerPhone": "9845012345",
      "sentiment": "NEGATIVE",
      "status": "NEW",
      "createdAt": "2026-11-27T07:30:00.000Z"
    }
  ]
}
```
- **Component**: `ReviewTriageQueue.tsx`

#### 4. `PATCH /api/v1/reviews/:id/status`
- **Description**: Update triage status of a review.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Request Body**: `{ "status": "IN_REVIEW" }`

#### 5. `POST /api/v1/reviews/:id/notes` & `GET /api/v1/reviews/:id/notes`
- **Description**: Add/read private internal staff notes. **Never exposed to customers.**
- **Auth**: Bearer `<accessToken>` (Staff roles)
- **Request Body**: `{ "note": "Spoke to technician. AC motor being repaired today by 3 PM." }`

---

### Module 13: Electricity & Submetering Management
Base Path: `/api/v1/meter-readings`

#### 1. `POST /api/v1/meter-readings`
- **Description**: Record a new electricity submeter reading.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`)
- **Request Body**:
```json
{
  "meterId": "MTR-BLR-01",
  "branchId": "6740b3c...",
  "previousReading": 12450.5,
  "currentReading": 12890.0,
  "readingDate": "2026-11-27T00:00:00.000Z",
  "ratePerUnit": 1150
}
```
- **Success Response (201 Created)**:
```json
{
  "success": true,
  "message": "Meter reading recorded",
  "data": {
    "id": "6744a01...",
    "meterId": "MTR-BLR-01",
    "unitsConsumed": 439.5,
    "totalAmount": 505425,
    "status": "PENDING_CONFIRMATION"
  }
}
```
- **Component**: `RecordMeterReadingModal.tsx`
- **Financial Note**: `ratePerUnit: 1150` = ₹11.50 per kWh. `totalAmount: 505425` = ₹5,054.25.

#### 2. `GET /api/v1/meter-readings`
- **Description**: List meter readings with units consumed and invoice status.
- **Auth**: Bearer `<accessToken>` | **Success (200 OK)**: `{ "success": true, "data": [ ... ] }`

#### 3. `POST /api/v1/meter-readings/:id/confirm`
- **Description**: Validate reading and lock consumption calculation.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `MANAGER`)
- **Success Response (200 OK)**: `{ "success": true, "message": "Reading confirmed" }`

#### 4. `POST /api/v1/meter-readings/:id/invoice`
- **Description**: Generate custom invoice for consumed electricity units.
- **Auth**: Bearer `<accessToken>` (Roles: `OWNER`, `ADMIN`, `ACCOUNTANT`)
- **Request Body**:
```json
{
  "customerId": "6740c001...",
  "dueDate": "2026-12-05T00:00:00.000Z"
}
```
- **Success Response (201 Created)**: Returns generated invoice object.

---

### Module 14: Super Admin Platform Operations
Base Path: `/api/v1/super-admin`

> [!NOTE]
> All Super Admin endpoints require the `SUPER_ADMIN` system role and use isolated rate limiters.

#### 1. `POST /api/v1/super-admin/auth/login`
- **Request Body**: `{ "email": "superadmin@100cr.internal", "password": "..." }` -> Initiates OTP flow.

#### 2. `POST /api/v1/super-admin/auth/verify-otp`
- **Request Body**: `{ "tempToken": "...", "otp": "..." }` -> Returns `{ "accessToken": "..." }`.

#### 3. `GET /api/v1/super-admin/dashboard/overview`
- **Description**: Platform-wide KPI overview: Total tenants, active MRR, live users, and critical system health alerts.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Success Response (200 OK)**:
```json
{
  "success": true,
  "data": {
    "totalBusinesses": 128,
    "activeSubscriptions": 114,
    "mrrPaise": 57000000,
    "totalCustomers": 45910,
    "systemHealth": "HEALTHY"
  }
}
```
- **Component**: `SuperAdminDashboard.tsx`

#### 4. `GET /api/v1/super-admin/businesses` (Alias: `/tenants`)
- **Description**: Paginated directory of all tenant businesses on the platform.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Query Parameters**: `page`, `pageSize`, `search`, `status` (`ACTIVE | SUSPENDED | PENDING`)
- **Success Response (200 OK)**: `{ "success": true, "data": [ ... ] }`

#### 5. `POST /api/v1/super-admin/businesses/:tenantId/suspend`
- **Description**: Platform intervention to suspend a delinquent or violating tenant.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Request Body**:
```json
{
  "reason": "Payment default after 30-day grace period"
}
```

#### 6. `POST /api/v1/super-admin/businesses/:tenantId/reactivate`
- **Description**: Reactivate a previously suspended tenant.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Request Body**: `{ "reason": "Outstanding dues cleared" }`

#### 7. `PUT /api/v1/super-admin/businesses/:tenantId/subscription`
- **Description**: Super admin override of plan, expiration, or branch/customer quotas.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Request Body**:
```json
{
  "planId": "plan_enterprise",
  "status": "ACTIVE",
  "expiresAt": "2028-01-01T00:00:00.000Z",
  "maxBranches": 10,
  "maxCustomers": 5000
}
```

#### 8. `GET /api/v1/super-admin/audit-logs`
- **Description**: Immutable platform audit stream across all tenants.
- **Auth**: Bearer `<superAdminAccessToken>`
- **Query Parameters**: `page`, `pageSize`, `tenantId`, `action`, `startDate`, `endDate`
- **Success Response (200 OK)**: `{ "success": true, "data": [ ... ] }`

#### 9. `GET /api/v1/super-admin/health/metrics`
- **Description**: Deep system vitals (Database latency, memory usage, request counts).
- **Auth**: Bearer `<superAdminAccessToken>` | **Success (200 OK)**: `{ "success": true, "data": { ... } }`

---

## 3. Frontend UX Flows & Integration Patterns

### 3.1 Razorpay Payment Checkout Flow

```mermaid
sequenceDiagram
    autonumber
    actor Customer as User / Customer
    participant Frontend as Frontend App (React)
    participant Backend as Express Backend API
    participant Razorpay as Razorpay Checkout SDK

    Customer->>Frontend: Clicks "Pay Online" (₹1,301.00)
    Frontend->>Backend: POST /api/v1/payments/order { invoiceId, amount: 130100 }
    Backend-->>Frontend: Returns { orderId, amount: 130100, keyId, businessName }
    
    Frontend->>Razorpay: Initialize new window.Razorpay(options).open()
    Razorpay-->>Customer: Displays UPI / Cards / NetBanking Modal
    Customer->>Razorpay: Completes payment authorization
    Razorpay-->>Frontend: Handler callback returns { razorpay_order_id, razorpay_payment_id, razorpay_signature }

    Frontend->>Backend: POST /api/v1/payments/verify with signature & Idempotency-Key
    Backend->>Backend: Validates HMAC-SHA256 signature, updates invoice, issues receipt
    Backend-->>Frontend: Returns { paymentId, receiptNumber: "REC-2026-0003", invoiceStatus: "PAID" }
    
    Frontend-->>Customer: Shows confetti toast + triggers "Download Receipt" modal
```

#### Frontend Razorpay React Hook (`useRazorpayCheckout.ts`)
```typescript
import { useState } from 'react';
import { apiClient } from '../api/client';

interface CheckoutOptions {
  invoiceId: string;
  amountPaise: number;
  onSuccess: (receiptNumber: string) => void;
  onError: (errorMsg: string) => void;
}

export const useRazorpayCheckout = () => {
  const [isLoading, setIsLoading] = useState(false);

  const startCheckout = async ({ invoiceId, amountPaise, onSuccess, onError }: CheckoutOptions) => {
    setIsLoading(true);
    try {
      // 1. Create Gateway Order on Backend
      const orderRes = await apiClient.post('/payments/order', {
        invoiceId,
        amount: amountPaise,
      });

      const { orderId, amount, keyId, businessName, customer } = orderRes.data.data;

      // 2. Open Razorpay Modal
      const options = {
        key: keyId,
        amount,
        currency: 'INR',
        name: businessName,
        description: `Invoice Settlement`,
        order_id: orderId,
        prefill: {
          name: customer?.name,
          email: customer?.email,
          contact: customer?.phone,
        },
        theme: { color: '#1E40AF' },
        handler: async (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            // 3. Verify Payment on Backend
            const verifyRes = await apiClient.post(
              '/payments/verify',
              {
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              },
              {
                headers: { 'Idempotency-Key': crypto.randomUUID() },
              }
            );

            onSuccess(verifyRes.data.data.receiptNumber);
          } catch (err: any) {
            onError(err.response?.data?.message || 'Payment verification failed');
          }
        },
        modal: {
          ondismiss: () => {
            setIsLoading(false);
          },
        },
      };

      const razorpayInstance = new (window as any).Razorpay(options);
      razorpayInstance.open();
    } catch (err: any) {
      onError(err.response?.data?.message || 'Failed to initiate order');
    } finally {
      setIsLoading(false);
    }
  };

  return { startCheckout, isLoading };
};
```

---

### 3.2 WhatsApp Defaulter Reminder Launcher

The backend automatically schedules automated reminders. For on-demand staff communication from the frontend, construct standard WhatsApp Click-to-Chat URLs without requiring third-party libraries:

```typescript
export const openWhatsAppReminder = (
  phone: string,
  customerName: string,
  invoiceNumber: string,
  amountPaise: number,
  dueDate: string
) => {
  const formattedAmount = `₹${(amountPaise / 100).toFixed(2)}`;
  const cleanPhone = phone.replace(/\D/g, '');
  const internationalPhone = cleanPhone.startsWith('91') ? cleanPhone : `91${cleanPhone}`;

  const message = encodeURIComponent(
    `Dear ${customerName},\n\nThis is a gentle reminder regarding your pending invoice ${invoiceNumber} of ${formattedAmount} due on ${new Date(
      dueDate
    ).toLocaleDateString('en-IN')}.\n\nPlease click here to pay online or visit the front desk.\n\nThank you!`
  );

  window.open(`https://wa.me/${internationalPhone}?text=${message}`, '_blank');
};
```

---

## 4. Comprehensive Data Models & Field Mapping

| Frontend Input Field | API Backend Field | Type | Required | Transformation / Validation Rule | Example |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phone / Mobile** | `phone` | `string` | **Yes** | 10 Indian digits, strip `+91`, spaces, hyphens | `"9845012345"` |
| **Amount (₹)** | `amount` / `price` | `number` | **Yes** | **Multiply rupees by 100 to integer paise** | `109900` (= ₹1,099.00) |
| **Start Date** | `startDate` | `string` | **Yes** | Convert local picker date to UTC ISO string | `"2026-12-01T00:00:00.000Z"` |
| **Duration Unit** | `durationUnit` | `string` | **Yes** | Enum: `DAYS`, `WEEKS`, `MONTHS`, `YEARS` | `"MONTHS"` |
| **Payment Method** | `method` | `string` | **Yes** | Enum: `CASH`, `UPI`, `CARD`, `BANK_TRANSFER`, `CHEQUE` | `"UPI"` |
| **Manual Reason** | `reason` | `string` | **Yes (Manual)** | Mandatory min 5 chars for voids/corrections | `"Customer forgot phone"` |
| **Rating** | `rating` | `number` | **Yes** | Integer 1 to 5 | `5` |
| **Tenant Context** | Header `x-tenant-id`| `string` | Multi-branch | Active business ObjectId | `"6740b1a..."` |

---

## 5. Frontend Changes Required (Action Checklist)

1. **Currency Converter Utility**:
   - Create `src/utils/currency.ts` with `toPaise(rupees: number): number` and `toRupees(paise: number): string`.
   - Update every invoice, membership plan, custom charge, and payment input form to use this converter.

2. **Tenant Context Store**:
   - Implement Zustand or React Context (`TenantContext`) storing `tenantId`, `role`, and `branches`.
   - Inject `x-tenant-id` into Axios request headers dynamically.

3. **Mandatory Reason Fields**:
   - Add required text input modals for:
     - Manual Attendance Check-in (`reason`)
     - Manual Attendance Check-out (`reason`)
     - Attendance Correction & Voiding (`reason`)
     - Invoice Voiding (`reason`)
     - Payment Receipt Cancellation (`reason`)
     - Payment Refund (`reason`)

4. **Anti-Review Gating Adherence**:
   - Ensure `PublicReviewLandingPage.tsx` displays the Google Review redirect button **unconditionally**, even if the customer selected 1 or 2 stars.

5. **Idempotency Key Generator**:
   - In Axios wrappers, attach `Idempotency-Key: crypto.randomUUID()` for manual payments, order verification, and public form submissions.

