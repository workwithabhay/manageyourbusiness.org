# Deployment & Production Setup Guide

## 1. Prerequisites

- **Node.js**: Version 20.x or higher (Tested and verified on Node.js v26.x).
- **MongoDB**: Version 6.0+ (Replica Set recommended for distributed transaction support).
- **SMTP Provider**: Gmail SMTP (with Google App Password) or ZeptoMail transactional API.

---

## 2. Environment Configuration

Create a `.env` file in the root directory following `.env.example`:

```bash
# Server Environment
NODE_ENV=production
PORT=5000
API_BASE_URL=https://api.yourdomain.com/api/v1
FRONTEND_URL=https://app.yourdomain.com

# Database Connection
MONGODB_URI=mongodb+srv://<user>:<password>@cluster.mongodb.net/mbackend_prod?retryWrites=true&w=majority

# Cryptographic Secrets (Min 32 characters each)
JWT_ACCESS_SECRET=generate-a-cryptographically-secure-random-secret-32-chars
JWT_REFRESH_SECRET=generate-a-different-cryptographically-secure-random-secret-32-chars
JWT_ISSUER=mbackend-platform
JWT_AUDIENCE=mbackend-client
ACCESS_TOKEN_TTL=15m
SESSION_MAX_LIFETIME_HOURS=24

# OTP Settings
OTP_EXPIRY_MINUTES=5
OTP_RESEND_COOLDOWN_SECONDS=60
OTP_MAX_ATTEMPTS=5
OTP_MAX_HOURLY_SENDS=5

# Super Admin Platform Configuration
SUPER_ADMIN_EMAIL=workwithabhaythakur@gmail.com
SUPER_ADMIN_EMAILS=workwithabhaythakur@gmail.com,platform.admin@yourdomain.com

# Email Provider Configuration (Gmail SMTP)
EMAIL_PROVIDER=gmail
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-company-email@gmail.com
SMTP_PASSWORD=your-google-app-password
SMTP_FROM_EMAIL=no-reply@yourdomain.com
SMTP_FROM_NAME=MBackend Operations Platform

# Security & CORS
CORS_ORIGINS=https://app.yourdomain.com
COOKIE_SECRET=generate-another-random-cookie-secret-32-chars
COOKIE_DOMAIN=.yourdomain.com
COOKIE_SECURE=true

# Logging
LOG_LEVEL=info
```

---

## 3. Gmail SMTP Setup Instructions

To use Gmail SMTP as the transactional email provider:
1. Log in to the Google Account: `your-company-email@gmail.com`.
2. Navigate to **Google Account Settings** -> **Security**.
3. Under "How you sign in to Google", enable **2-Step Verification**.
4. Search for **App passwords** (or go to `https://myaccount.google.com/apppasswords`).
5. Create an App password named "MBackend Production".
6. Copy the generated 16-character password (e.g., `abcd efgh ijkl mnop`).
7. Paste it into `.env` as `SMTP_PASSWORD=abcdefghijklmnop` (without spaces).
8. Set `SMTP_USER=your-company-email@gmail.com`.

---

## 4. Database Initialization & Seeding

Compile the application and seed the commercial SaaS pricing plans:

```bash
# Install dependencies
npm install --omit=dev

# Compile TypeScript
npm run build

# Seed SaaS Plans (Starter ₹299, Growth ₹799, Business ₹1,099)
node dist/database/seed.js
```
The seed script is strictly idempotent: re-running it will update existing plan definitions without creating duplicates.

---

## 5. Running the Application in Production

### Using PM2 Process Manager
```bash
# Install PM2 globally
npm install -g pm2

# Start server process
pm2 start dist/server.js --name "mbackend-api" -i max

# Monitor logs
pm2 logs mbackend-api
```

### Using Docker
```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json tsconfig.json ./
RUN npm ci
COPY src/ ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
EXPOSE 5000
CMD ["node", "dist/server.js"]
```

---

## 6. Health Check Probes

Configure load balancer and container orchestrator health checks:
- **Liveness Probe**: `GET /health/live` (Checks HTTP process responsiveness).
- **Readiness Probe**: `GET /health/ready` (Verifies active MongoDB connection pool).

