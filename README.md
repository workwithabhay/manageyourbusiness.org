# MBackend — Multi-Tenant SaaS Platform (Phase 1 Foundation)

Production-grade, secure, multi-tenant backend foundation for membership and business operations facilities (Gyms, Fitness Centres, Hostels, PGs, Libraries, Study Halls, and Yoga Studios).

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

## Documentation

Comprehensive architectural and implementation guides are available in the [`docs/`](file:///Users/abhhiolics/Desktop/mbackend/docs) directory:

- [System Architecture](file:///Users/abhhiolics/Desktop/mbackend/docs/architecture.md)
- [API Reference & Endpoints](file:///Users/abhhiolics/Desktop/mbackend/docs/api-reference.md)
- [Database Schema & Indexes](file:///Users/abhhiolics/Desktop/mbackend/docs/database-design.md)
- [Authentication & Security](file:///Users/abhhiolics/Desktop/mbackend/docs/authentication.md)
- [Production Deployment Guide](file:///Users/abhhiolics/Desktop/mbackend/docs/deployment.md)

