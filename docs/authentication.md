# Authentication, Tokens, and Multi-Tenant Security

## 1. OTP-Based Passwordless Architecture

MBackend eliminates password compromise vulnerabilities by implementing a secure email OTP authentication flow.

### OTP Security Specifications
- **Generation**: Cryptographically secure 6-digit random integers via `crypto.randomInt(100000, 1000000)`.
- **Peppered Hash Storage**: The raw OTP is combined with the user's normalized email and hashed using HMAC-SHA256 with the server's `JWT_ACCESS_SECRET` as pepper. Raw OTPs are never stored in the database or written to server logs.
- **Constant-Time Verification**: Verification uses `crypto.timingSafeEqual` over fixed-length binary buffers to prevent side-channel timing attacks.
- **Validity & Cooldown**:
  - Expiry: 5 minutes.
  - Resend Cooldown: 60 seconds enforced at the service level.
  - Rate Limiter: Max 5 OTP sends per email per hour.
  - Attempt Limits: Maximum 5 incorrect verification attempts per OTP. The 6th attempt locks the OTP.
- **Atomic Consumption**: OTP consumption is executed atomically using Mongoose `findOneAndUpdate`, guaranteeing that concurrent requests cannot double-verify the same OTP.

---

## 2. Token Lifecycle & Session Management

```
[ Client Login ]
       │
       ▼
[ Verify OTP ] ──► Creates Session (expiresAt = Date.now() + 24 hours)
       │
       ├─────────────────────────────────┬─────────────────────────────────┐
       ▼                                 ▼                                 ▼
[ 15-Minute Access JWT ]       [ Rotating Refresh Token ]      [ HttpOnly Secure Cookie ]
(userId, sessionId, tenantId)   (SHA-256 hash in Session)       (SameSite: 'strict', path: '/')
       │                                 │
       ▼                                 ▼
API Requests (Bearer)          POST /auth/refresh
                                         │
                                         ▼
                               [ Validates Hash & Absolute 24h ]
                                         │
                                         ├─ Valid: Issues new Refresh Token (rotated)
                                         │         Issues new 15-min Access JWT
                                         │         *Leaves session.expiresAt unchanged*
                                         │
                                         ├─ Reused Old Token: REVOKES ALL USER SESSIONS!
                                         │
                                         └─ Past 24h: Returns AUTH_SESSION_EXPIRED (401)
```

### Refresh Token Rotation & Reuse Detection
1. When `/api/v1/auth/refresh` is called, the provided refresh token is hashed with SHA-256 and matched against `SessionModel`.
2. Upon successful validation, a **new refresh token** is issued, and the previous token's hash is stored in `session.previousTokenHashes`.
3. If an attacker replays a previously used refresh token, the server detects it in `previousTokenHashes`. The system immediately revokes **all** active sessions for that user and records a high-priority security audit event (`SECURITY_ALERT_REFRESH_TOKEN_REUSE`).
4. **24-Hour Absolute Ceiling**: Rotating a refresh token never extends `session.expiresAt`. After 24 hours from initial authentication, the session is invalidated, forcing the user to re-authenticate with email OTP.

---

## 3. Strict Multi-Tenant Isolation

1. **Session-Resolved Identity**: The `authenticate` middleware loads the validated `ISession` and attaches `req.tenantId` directly from the authenticated session.
2. **Anti-Spoofing Guard (`resolveTenant`)**:
   - Compares any client-provided `tenantId` in request parameters, query strings, or body payloads against `req.tenantId`.
   - If a mismatch is detected, the request is immediately terminated with HTTP 403 `CROSS_TENANT_ACCESS_DENIED`.
3. **Database Repository Scoping**: All operational database queries are explicitly scoped to `{ tenantId: req.tenantId }`. A tenant cannot query or mutate records belonging to any other business.

