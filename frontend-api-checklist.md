# 100Cr SaaS Platform — Frontend API Integration Checklist (`frontend-api-checklist.md`)

Use this interactive checklist to track frontend integration across all **127 backend APIs**.

Status Legend:
- `[ ] Not Started`
- `[-] In Progress`
- `[x] Integrated`
- `[*] Tested`

---

## 1. System Health & Diagnostics (`/health` & `/api/v1/health`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [ ] | `GET` | `/health` (or `/api/v1/health`) | Public | None | Status Banner / Dev Health Check | Full diagnostics: DB latency, memory, uptime |
| [ ] | `GET` | `/health/live` | Public | None | Health Monitoring Indicator | Kubernetes / Docker liveness probe (`{ "status": "ok" }`) |
| [ ] | `GET` | `/health/ready` | Public | None | Network Health Ping | Checks MongoDB readiness (`ready: true/false`) |

---

## 2. Staff Authentication & Session Lifecycle (`/api/v1/auth`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `POST` | `/api/v1/auth/register` | Public | None | `src/components/ui/auth-01.tsx` | Integrated with `registerSchema` (owner, business, category, address) |
| [*] | `POST` | `/api/v1/auth/verify-email` | Public | None | `src/components/ui/auth-01.tsx` | Verifies 6-digit email OTP; sets access token + HttpOnly refresh cookie |
| [*] | `POST` | `/api/v1/auth/login` | Public | None | `src/components/ui/auth-01.tsx` | Passwordless email OTP request (`{ email }`) |
| [*] | `POST` | `/api/v1/auth/verify-login-otp`| Public | None | `src/components/ui/auth-01.tsx` | Verifies `{ email, otp }`; sets access token + HttpOnly refresh cookie |
| [*] | `POST` | `/api/v1/auth/resend-otp` | Public | None | `src/components/ui/auth-01.tsx` | Resends OTP with `purpose` and 60s cooldown timer |
| [*] | `POST` | `/api/v1/auth/refresh` | Public | None | `src/lib/api/client.ts` | Single-flight silent refresh via HttpOnly cookie (`credentials: include`) |
| [*] | `POST` | `/api/v1/auth/logout` | Bearer | Any Authenticated | `sidebar.tsx` / `settings-page.tsx` | Revokes current session & clears HttpOnly refresh cookie |
| [*] | `POST` | `/api/v1/auth/logout-all` | Bearer | Any Authenticated | `settings-page.tsx` | Revokes all active user sessions |
| [*] | `GET` | `/api/v1/auth/me` | Bearer | Any Authenticated | `src/context/auth-context.tsx` | Restores & verifies user/tenant/role/session state |

---

## 3. Business Context & Tenant Settings (`/api/v1/business`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/business/context` | Bearer | Member | `src/context/business-context.tsx` / `dashboard-layout.tsx` | Resolves tenant, defaultBranch, role, subscription & suspension/expiry guards |
| [*] | `GET` | `/api/v1/business/profile` | Bearer | `OWNER`, `ADMIN` | `settings-page.tsx` | Fetches business profile, address, owner & branches |
| [*] | `PATCH` | `/api/v1/business/profile` | Bearer | `OWNER`, `ADMIN` | `settings-page.tsx` | Updates name, category, logoUrl, description, address; refreshes context |

---

## 4. SaaS Platform Subscriptions (`/api/v1/subscriptions`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [ ] | `GET` | `/api/v1/subscriptions/plans` | Public | None | `PricingPlansView.tsx` | Catalog of SaaS tiers (Starter, Pro, Enterprise) |
| [ ] | `GET` | `/api/v1/subscriptions/current` | Bearer | Member | `BillingOverviewPage.tsx` | Active SaaS subscription, quotas, customer limits |
| [ ] | `GET` | `/api/v1/subscriptions/history` | Bearer | Member | `SubscriptionHistoryTable.tsx` | Past subscription renewals and billing receipts |
| [ ] | `POST` | `/api/v1/subscriptions/checkout-intent`| Bearer | `OWNER`, `ADMIN` | `UpgradePlanModal.tsx` | Generates Razorpay order for SaaS tier upgrade |

---

## 5. Customer Management (`/api/v1/customers`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/customers` | Bearer | Staff | `customers-page.tsx` | Server-side pagination (`page`, `limit`), debounced `search`, `status`, `source`, `sortBy` |
| [*] | `GET` | `/api/v1/customers/:id` | Bearer | Staff | `customer-modals.tsx` | Full profile, customFields, memberships, invoices (paise→INR) |
| [*] | `GET` | `/api/v1/customers/:id/attendance`| Bearer| Staff | `customer-modals.tsx` | Customer attendance history logs |
| [*] | `POST` | `/api/v1/customers` | Bearer | Staff (Write) | `customer-modals.tsx` | Create customer matching `createCustomerSchema` |
| [*] | `PUT` | `/api/v1/customers/:id` | Bearer | Staff (Write) | `customer-modals.tsx` | Update customer matching `updateCustomerSchema` |
| [*] | `PATCH` | `/api/v1/customers/:id/status`| Bearer | `OWNER`, `ADMIN`, `MANAGER` | `customers-page.tsx` | Toggle status (`ACTIVE` / `INACTIVE`) with confirmation |
| [*] | `DELETE`| `/api/v1/customers/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `customers-page.tsx` | Soft-archives customer with confirmation dialog |

---

## 6. Dynamic Registration Forms (`/api/v1/registration-forms`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/registration-forms/active` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `forms.service.ts` | Fetches active published form schema |
| [*] | `GET` | `/api/v1/registration-forms` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `registration-forms-page.tsx` | Lists non-archived forms with version & status |
| [*] | `GET` | `/api/v1/registration-forms/:id/versions/:v` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `forms.service.ts` | Fetches specific immutable version snapshot |
| [*] | `GET` | `/api/v1/registration-forms/:id/versions` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `registration-form-modals.tsx` | Lists immutable published versions |
| [*] | `GET` | `/api/v1/registration-forms/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `forms.service.ts` | Fetches form definition by ID |
| [*] | `POST` | `/api/v1/registration-forms` | Bearer | `OWNER`, `ADMIN` | `registration-form-modals.tsx` | Creates form from template or custom |
| [*] | `PUT` | `/api/v1/registration-forms/:id` | Bearer | `OWNER`, `ADMIN` | `registration-form-modals.tsx` | Saves draft fields, keys, options & ordering |
| [*] | `POST` | `/api/v1/registration-forms/:id/publish` | Bearer | `OWNER`, `ADMIN` | `registration-form-modals.tsx` | Publishes immutable version snapshot |
| [*] | `POST` | `/api/v1/registration-forms/:id/activate` | Bearer | `OWNER`, `ADMIN` | `registration-forms-page.tsx` | Atomically activates form (1 active per tenant) |
| [*] | `POST` | `/api/v1/registration-forms/:id/deactivate` | Bearer | `OWNER`, `ADMIN` | `registration-forms-page.tsx` | Deactivates active form |
| [*] | `DELETE`| `/api/v1/registration-forms/:id` | Bearer | `OWNER`, `ADMIN` | `registration-forms-page.tsx` | Archives non-active form with confirmation |

---

## 7. Registration QR Codes (`/api/v1/registration-qr`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/registration-qr` | Bearer | Staff | `registration-form-modals.tsx` | Fetches publicToken & registrationUrl; renders local SVG QR |
| [*] | `POST` | `/api/v1/registration-qr/rotate` | Bearer | `OWNER`, `ADMIN` | `registration-form-modals.tsx` | Rotates publicToken with confirmation |

---

## 8. Public Customer Registration (`/api/v1/public/registration`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/public/registration/:token` | Public | None | `src/app/register/[token]/page.tsx` | Public dynamic form schema without auth |
| [*] | `POST` | `/api/v1/public/registration/:token/submit` | Public | None | `src/app/register/[token]/page.tsx` | Submits `{ idempotencyKey, data }` + shows WhatsApp link |]

---

## 9. Membership Plans (`/api/v1/membership-plans`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/membership-plans` | Bearer | Operational Staff | `membership-plans-page.tsx` | List plans; price in paise via `formatPaiseToInr` |
| [*] | `GET` | `/api/v1/membership-plans/:id` | Bearer | Operational Staff | `membership-plan-modals.tsx` (`PlanDetailModal`) | Single plan with duration, billing interval, branches, and benefits |
| [*] | `POST` | `/api/v1/membership-plans` | Bearer | `OWNER`, `ADMIN` | `membership-plan-modals.tsx` (`PlanFormModal`) | Create plan (price converted via `toPaise`) |
| [*] | `PUT` | `/api/v1/membership-plans/:id` | Bearer | `OWNER`, `ADMIN` | `membership-plan-modals.tsx` (`PlanFormModal`) | Update plan pricing, duration, benefits, or branches |
| [*] | `PATCH`| `/api/v1/membership-plans/:id/status` | Bearer | `OWNER`, `ADMIN` | `membership-plans-page.tsx` | Toggle `ACTIVE`, `INACTIVE`, `ARCHIVED` |
| [*] | `DELETE`| `/api/v1/membership-plans/:id` | Bearer | `OWNER`, `ADMIN` | `membership-plans-page.tsx` | Soft archives plan (`ARCHIVED`) |

---

## 10. Custom Charges & Add-ons (`/api/v1/custom-charges`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/custom-charges` | Bearer | Operational Staff | `custom-charges-page.tsx` | List add-ons & fees with status, type, branch, and search filters |
| [*] | `GET` | `/api/v1/custom-charges/:id` | Bearer | Operational Staff | `custom-charge-modals.tsx` (`ChargeDetailModal`) | Single custom charge details |
| [*] | `POST` | `/api/v1/custom-charges` | Bearer | `OWNER`, `ADMIN` | `custom-charge-modals.tsx` (`ChargeFormModal`) | Create charge (amount converted via `toPaise`) |
| [*] | `PUT` | `/api/v1/custom-charges/:id` | Bearer | `OWNER`, `ADMIN` | `custom-charge-modals.tsx` (`ChargeFormModal`) | Update charge name, amount, frequency, or branches |
| [*] | `DELETE`| `/api/v1/custom-charges/:id` | Bearer | `OWNER`, `ADMIN` | `custom-charges-page.tsx` | Deactivates charge (`INACTIVE`) |
| [*] | `POST` | `/api/v1/custom-charges/assign` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST` | `custom-charge-modals.tsx` (`AssignChargeModal`) | Assigns template or ad-hoc charge to customer with `idempotencyKey` and generates `ISSUED` invoice |

---

## 11. Customer Memberships (`/api/v1/memberships`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/memberships` | Bearer | Operational Staff | `memberships-page.tsx` & `customer-modals.tsx` | Filter by `customerId`, `status`, `branchId`, `planId`, `search` |
| [*] | `GET` | `/api/v1/memberships/:id` | Bearer | Operational Staff | `membership-modals.tsx` (`MembershipDetailModal`) | Active dates, plan snapshot, pricing breakdown, hold history |
| [*] | `POST` | `/api/v1/memberships` | Bearer | Staff (Write) | `membership-modals.tsx` (`AssignMembershipModal`) | Enrolls customer with `idempotencyKey` and **auto-creates unpaid invoice** |
| [*] | `POST` | `/api/v1/memberships/:id/renew` | Bearer | Staff (Write) | `membership-modals.tsx` (`RenewMembershipModal`) | Renews membership and generates renewal invoice |
| [*] | `POST` | `/api/v1/memberships/:id/hold` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `membership-modals.tsx` (`HoldMembershipModal`) | Puts ACTIVE membership `ON_HOLD` (`reason`) |
| [*] | `POST` | `/api/v1/memberships/:id/reactivate`| Bearer | `OWNER`, `ADMIN`, `MANAGER` | `memberships-page.tsx` & `customer-modals.tsx` | Unfreezes `ON_HOLD` membership and extends `endDate` |
| [*] | `POST` | `/api/v1/memberships/:id/cancel` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `membership-modals.tsx` (`CancelMembershipModal`) | Cancels membership with required `reason` |
| [*] | `POST` | `/api/v1/memberships/:id/billing-periods/next-invoice` | Bearer | Staff (Write) | `memberships-page.tsx` & `MembershipDetailModal` | Generates next cycle invoice for recurring plans (`memberships.service.ts` + unit tested) |

---

## 12. Billing & Invoices (`/api/v1/invoices`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/invoices` | Bearer | Staff | `invoices-page.tsx` & `customer-modals.tsx` | Filters: `status`, `customerId`, `startDate`, `endDate`, `search` |
| [*] | `GET` | `/api/v1/invoices/customer/:customerId/summary` | Bearer | Staff | `customer-modals.tsx` | Authoritative `totalBilled`, `totalPaid`, `outstandingBalance`, `overdueBalance` |
| [*] | `GET` | `/api/v1/invoices/:id` | Bearer | Staff | `invoice-modals.tsx` (`InvoiceDetailModal`) | Subtotal, discounts, line items, paid & outstanding balance |
| [ ] | `GET` | `/api/v1/invoices/:id/render` | Bearer | Staff | `InvoicePrintPreview.tsx` | Renderable HTML/PDF document preview |
| [*] | `POST` | `/api/v1/invoices/:id/void` | Bearer | `OWNER`, `ADMIN`, `ACCOUNTANT` | `invoice-modals.tsx` (`VoidInvoiceModal`) | Voids invoice with required `reason` |

---

## 13. Payments, Gateways & Defaulter Automation (`/api/v1/payments`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `POST` | `/api/v1/payments/webhook` | Public | Webhook Secret | Gateway Integration | Razorpay raw-body HMAC SHA256 webhook + deduplication (`paymentAcceptance.test.ts`) |
| [*] | `GET` | `/api/v1/payments/analytics` | Bearer | `OWNER`, `ADMIN`, `ACCOUNTANT` | `payments-page.tsx`, `dashboard-page.tsx`, `analytics-page.tsx` | Net/gross/refunded paise, outstanding, defaulters, methodBreakdown |
| [*] | `POST` | `/api/v1/payments/reminders/run` | Bearer | `OWNER`, `ADMIN` | `payments-page.tsx` | Triggers overdue payment reminder job |
| [*] | `POST` | `/api/v1/payments/manual` | Bearer | Staff (Write) | `payment-modals.tsx` (`RecordManualPaymentModal`) | Offline settlement (`CASH`, `UPI`, `CARD`, `CHEQUE`, `BANK_TRANSFER`, `NET_BANKING`, `OTHER`) |
| [*] | `POST` | `/api/v1/payments/order` | Bearer | Staff or Customer | `payment-modals.tsx` (`OnlinePaymentModal`) | Creates Razorpay / Mock gateway order (`PENDING`) |
| [*] | `POST` | `/api/v1/payments/verify` | Bearer | Staff or Customer | `payment-modals.tsx` (`OnlinePaymentModal`) | Verifies HMAC signature, settles balance, issues receipt |
| [*] | `GET` | `/api/v1/payments` | Bearer | Staff | `payments-page.tsx`, `customer-modals.tsx` | Filterable payments ledger |
| [*] | `GET` | `/api/v1/payments/:id` | Bearer | Staff | `payment-modals.tsx` (`PaymentDetailModal`) | Single transaction breakdown, allocations, refund history |
| [*] | `GET` | `/api/v1/payments/:id/receipt` | Bearer | Staff or Customer | `payment-modals.tsx` (`PaymentReceiptModal`) | Official sequential receipt (`REC-YYYY-XXXX`) |
| [*] | `POST` | `/api/v1/payments/receipts/:id/cancel`| Bearer| `OWNER`, `ADMIN`, `ACCOUNTANT` | `payment-modals.tsx` (`PaymentReceiptModal`) | Cancels receipt; requires `reason` |
| [*] | `POST` | `/api/v1/payments/:id/refund` | Bearer | `OWNER`, `ADMIN`, `ACCOUNTANT` | `payment-modals.tsx` (`RefundPaymentModal`) | Processes full/partial refund; requires `reason` |

---

## 14. Attendance Management, QRs & Branch Geofencing (`/api/v1/attendance`, `/api/v1/branches`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `POST` | `/api/v1/attendance/qr/validate` | Bearer | Customer / Staff | `/attend` | Validates scanned QR token & returns branch geofence policy |
| [*] | `POST` | `/api/v1/attendance/check-in` | Bearer | Customer / Staff | `/attend` | Check in via `qrToken` + optional GPS under branch policy |
| [*] | `POST` | `/api/v1/attendance/check-out` | Bearer | Customer / Staff | `/attend` | Closes attendance session at matching branch |
| [*] | `GET` | `/api/v1/attendance/my-current` | Bearer | Customer / Staff | `/attend` | Customer's active check-in session |
| [*] | `GET` | `/api/v1/attendance/my-history` | Bearer | Customer / Staff | `/attend`, `customer-modals.tsx` | Customer's attendance history logs |
| [*] | `POST` | `/api/v1/attendance/qr` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`AttendanceQrModal`) | Creates/rotates active branch QR code |
| [*] | `GET` | `/api/v1/attendance/qr` | Bearer | Staff | `attendance-modals.tsx` (`AttendanceQrModal`) | Lists branch attendance QR metadata |
| [*] | `GET` | `/api/v1/attendance/qr/:id` | Bearer | Staff | `attendance.service.ts` | Specific attendance QR code details |
| [*] | `POST` | `/api/v1/attendance/qr/:id/rotate` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`AttendanceQrModal`) | Rotates token and invalidates old QR |
| [*] | `POST` | `/api/v1/attendance/qr/:id/deactivate`| Bearer| `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`AttendanceQrModal`) | Deactivates attendance QR |
| [*] | `GET` | `/api/v1/attendance/current` | Bearer | Staff | `attendance-page.tsx` | Live count & list of currently checked-in customers |
| [*] | `GET` | `/api/v1/attendance/reports/summary`| Bearer| Management / Accountant | `attendance-page.tsx`, `dashboard-page.tsx`, `analytics-page.tsx` | Integrated check-ins, repeatVisitors, incompleteSessions, currentlyInside, breakdowns |
| [*] | `GET` | `/api/v1/attendance` | Bearer | Staff | `attendance-page.tsx` | Server-side paginated, searchable & filterable attendance history |
| [*] | `GET` | `/api/v1/attendance/:id` | Bearer | Staff | `attendance-modals.tsx` (`AttendanceDetailModal`) | Single attendance record details & correctionHistory |
| [*] | `POST` | `/api/v1/attendance/manual` | Bearer | Receptionist / Admin | `attendance-modals.tsx` (`ManualAttendanceModal`) | Manual entry; requires `customerId` and `reason` |
| [*] | `PATCH`| `/api/v1/attendance/:id/manual-close` | Bearer | Receptionist / Admin | `attendance-modals.tsx` (`AttendanceDetailModal`) | Manual checkout; requires `reason` |
| [*] | `PATCH`| `/api/v1/attendance/:id/correct` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`CorrectAttendanceModal`) | Corrects timestamps with immutable `correctionHistory[]`; requires `reason` |
| [*] | `POST` | `/api/v1/attendance/:id/void` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`VoidAttendanceModal`) | Voids record without hard delete; requires `reason` |
| [*] | `GET` | `/api/v1/branches` | Bearer | Staff | `attendance-page.tsx`, `attendance-modals.tsx` | Lists tenant branches & geofence config |
| [*] | `PATCH` | `/api/v1/branches/:id/geofence` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`BranchGeofenceModal`) | Configures branch coordinates, radius, accuracy & `locationPolicy` |
| [*] | `GET` | `/api/v1/public/attendance/device/status` | Device Cookie | Customer Device | `/attend` | Checks if browser `mk_device_token` cookie is an ACTIVE registered device |
| [*] | `POST` | `/api/v1/public/attendance/qr/validate` | Public | Customer Scanner | `/attend` | Validates Reception QR for unauthenticated customer scanner |
| [*] | `POST` | `/api/v1/public/attendance/device/enroll-otp/request` | Public | Customer | `/attend` | Sends one-time Email OTP for device enrollment |
| [*] | `POST` | `/api/v1/public/attendance/device/enroll-otp/verify` | Public + CSRF | Customer | `/attend` | Verifies OTP & sets `HttpOnly` `mk_device_token` cookie |
| [*] | `POST` | `/api/v1/public/attendance/device/enroll-code` | Public + CSRF | Customer | `/attend` | Redeems staff-issued `DEV-...` code & sets `mk_device_token` cookie |
| [*] | `POST` | `/api/v1/public/attendance/scan` | Device Cookie + CSRF | Customer Device | `/attend` | Passwordless daily scan: auto-decides `CHECK_IN` vs `CHECK_OUT` |
| [*] | `GET` | `/api/v1/attendance/devices` | Bearer | Staff | `attendance-modals.tsx` (`CustomerDevicesModal`) | Lists registered customer devices |
| [*] | `POST` | `/api/v1/attendance/devices/issue-enrollment-code` | Bearer | Staff | `attendance-modals.tsx` (`CustomerDevicesModal`) | Issues 15-min single-use enrollment/replacement code |
| [*] | `POST` | `/api/v1/attendance/devices/:id/block` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`CustomerDevicesModal`) | Blocks customer device with reason |
| [*] | `POST` | `/api/v1/attendance/devices/:id/revoke` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`CustomerDevicesModal`) | Revokes customer device with reason |
| [*] | `POST` | `/api/v1/attendance/devices/:id/rotate` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `attendance-modals.tsx` (`CustomerDevicesModal`) | Rotates credential & issues replacement code |

---

## 15. Reviews, Feedback & Service Recovery (`/api/v1/reviews`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/reviews/analytics` | Bearer | Management | `reviews-page.tsx`, `dashboard-page.tsx`, `analytics-page.tsx` | Integrated averageRating, ratingDistribution, resolutionRatePercent, branchBreakdown, dailyTrends |
| [*] | `POST` | `/api/v1/reviews/qr` | Bearer | Management | `reviews-modals.tsx` (`ReviewQrModal`) | Create branch or business-wide feedback QR + Google Review URL |
| [*] | `GET` | `/api/v1/reviews/qr` | Bearer | Staff | `reviews-modals.tsx` (`ReviewQrModal`) | List review QR codes |
| [*] | `GET` | `/api/v1/reviews/qr/:id` | Bearer | Staff | `reviews.service.ts` | Single review QR code details |
| [*] | `PATCH`| `/api/v1/reviews/qr/:id` | Bearer | Management | `reviews-modals.tsx` (`ReviewQrModal`) | Update feedback prompt and Google Review URL |
| [*] | `POST` | `/api/v1/reviews/qr/:id/rotate` | Bearer | Management | `reviews-modals.tsx` (`ReviewQrModal`) | Rotates token and invalidates old QR |
| [*] | `POST` | `/api/v1/reviews/qr/:id/deactivate`| Bearer| Management | `reviews-modals.tsx` (`ReviewQrModal`) | Deactivates review QR |
| [*] | `GET` | `/api/v1/reviews` (List Feedback)| Bearer | Staff | `reviews-page.tsx` | Server-side paginated, searchable & filterable feedback table |
| [*] | `GET` | `/api/v1/reviews/:id` | Bearer | Staff | `reviews-modals.tsx` (`FeedbackDetailModal`) | Full review text, status, and private internal notes |
| [*] | `PATCH`| `/api/v1/reviews/:id/status` | Bearer | Management | `reviews-modals.tsx` (`FeedbackDetailModal`) | Update triage status (`NEW`, `UNDER_REVIEW`, `CONTACTED`, `RESOLVED`, `CLOSED`) |
| [*] | `POST` | `/api/v1/reviews/:id/notes` | Bearer | Staff | `reviews-modals.tsx` (`FeedbackDetailModal`) | Add private internal note (never shown to customer) |
| [*] | `GET` | `/api/v1/reviews/:id/notes` | Bearer | Staff | `reviews.service.ts` | View staff service recovery audit trail |

---

## 16. Public Review Landing (`/api/v1/public/reviews`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/public/reviews/:token` | Public | None | `/review/[token]` (`page.tsx`) | Public review landing page (branding, prompt, direct Google URL) |
| [*] | `POST` | `/api/v1/public/reviews/:token/submit`| Public | None | `/review/[token]` (`page.tsx`) | Submit 1-5 stars. **Unconditionally returns googleReviewUrl (Anti-Gating)!** |

---

## 17. Electricity & Submetering Management (`/api/v1/meters` & `/api/v1/meter-readings`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/meters` | Bearer | Operational Staff | `electricity-page.tsx` | Search & filter registered meters with pagination |
| [*] | `POST` | `/api/v1/meters` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `electricity-modals.tsx` (`MeterFormModal`) | Register meter with customer, unit, initial reading & tariff |
| [*] | `PUT` | `/api/v1/meters/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `electricity-modals.tsx` (`MeterFormModal`) | Edit meter metadata & tariff (blocks customer reassignment after readings) |
| [*] | `PATCH` | `/api/v1/meters/:id/status` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `electricity-page.tsx` | Activate / deactivate meter |
| [*] | `GET` | `/api/v1/meter-readings/analytics` | Bearer | Management / Accountant | `electricity-page.tsx` | Real MongoDB aggregation for meters, units & utility balances |
| [*] | `POST` | `/api/v1/meter-readings` | Bearer | Staff (Write) | `electricity-modals.tsx` (`RecordReadingFromMeterModal`) | Record kWh reading; backend computes units & total paise |
| [*] | `GET` | `/api/v1/meter-readings` | Bearer | Staff | `electricity-page.tsx` & `customer-modals.tsx` | List meter readings with units consumed & linked invoice |
| [*] | `GET` | `/api/v1/meter-readings/:id` | Bearer | Staff | `electricity-modals.tsx` | Single reading record details |
| [*] | `POST` | `/api/v1/meter-readings/:id/confirm` | Bearer | Management | `electricity-page.tsx` | Validates reading and locks units consumed |
| [*] | `PATCH` | `/api/v1/meter-readings/:id/correct` | Bearer | Management | `electricity-modals.tsx` (`CorrectReadingModal`) | Audited correction; voids unpaid invoice, blocks paid invoices |
| [*] | `POST` | `/api/v1/meter-readings/:id/invoice` | Bearer | Management / Accountant | `electricity-page.tsx` | Atomically creates `ISSUED` invoice with idempotency |

---

## 18. Super Admin Platform Operations (`/api/v1/super-admin`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [ ] | `POST` | `/api/v1/super-admin/auth/login` | Public | None | `SuperAdminLoginPage.tsx` | Email/password login -> triggers 2FA OTP |
| [ ] | `POST` | `/api/v1/super-admin/auth/verify-otp` | Public | None | `SuperAdminOtpModal.tsx` | Submits super admin OTP; receives access token |
| [ ] | `POST` | `/api/v1/super-admin/auth/refresh` | Public | None | Interceptor | Super admin token refresh |
| [ ] | `POST` | `/api/v1/super-admin/auth/logout` | Bearer | `SUPER_ADMIN` | Logout Action | Super admin logout |
| [ ] | `GET` | `/api/v1/super-admin/auth/me` | Bearer | `SUPER_ADMIN` | Header Profile | Super admin current profile |
| [ ] | `POST` | `/api/v1/super-admin/auth/sessions/:sessionId/revoke` | Bearer | `SUPER_ADMIN` | Active Sessions Manager | Revoke specific super admin session |
| [ ] | `GET` | `/api/v1/super-admin/dashboard/overview` | Bearer | `SUPER_ADMIN` | `SuperAdminDashboard.tsx` | Total tenants, platform MRR, active users, health |
| [ ] | `GET` | `/api/v1/super-admin/analytics` | Bearer | `SUPER_ADMIN` | `PlatformAnalyticsPage.tsx` | Growth, churn, and revenue trends |
| [ ] | `GET` | `/api/v1/super-admin/businesses` | Bearer | `SUPER_ADMIN` | `TenantsDirectoryPage.tsx` | Search and list all SaaS customer tenants |
| [ ] | `GET` | `/api/v1/super-admin/businesses/:tenantId` | Bearer | `SUPER_ADMIN` | `TenantDetailView.tsx` | Tenant business detail, owner, branches |
| [ ] | `POST` | `/api/v1/super-admin/businesses/:tenantId/suspend` | Bearer | `SUPER_ADMIN` | Suspend Tenant Dialog | Platform suspension; requires `reason` |
| [ ] | `POST` | `/api/v1/super-admin/businesses/:tenantId/reactivate` | Bearer | `SUPER_ADMIN` | Reactivate Tenant Action | Reactivates suspended tenant |
| [ ] | `GET` | `/api/v1/super-admin/businesses/:tenantId/subscription` | Bearer | `SUPER_ADMIN` | Subscription Inspector | Current subscription tier and quotas |
| [ ] | `PUT` | `/api/v1/super-admin/businesses/:tenantId/subscription` | Bearer | `SUPER_ADMIN` | `OverrideSubscriptionModal.tsx`| Overrides plan, quotas, or expiration date |
| [ ] | `GET` | `/api/v1/super-admin/audit-logs` | Bearer | `SUPER_ADMIN` | `PlatformAuditLogPage.tsx` | Cross-tenant immutable audit log stream |
| [ ] | `GET` | `/api/v1/super-admin/health/metrics` | Bearer | `SUPER_ADMIN` | `SystemHealthMonitor.tsx` | Database ping, memory, request latency metrics |
| [ ] | `GET` | `/api/v1/super-admin/notifications` | Bearer | `SUPER_ADMIN` | Super Admin Notification Inbox | Strictly isolated platform-level alerts (new tenant, health, security) |
| [ ] | `GET` | `/api/v1/super-admin/notifications/unread-count` | Bearer | `SUPER_ADMIN` | Super Admin Bell Badge | Unread platform notification count |
| [ ] | `PATCH` | `/api/v1/super-admin/notifications/:id/read` | Bearer | `SUPER_ADMIN` | Super Admin Notification Inbox | Mark platform notification read |
| [ ] | `POST` | `/api/v1/super-admin/notifications/read-all` | Bearer | `SUPER_ADMIN` | Super Admin Notification Inbox | Mark all platform notifications read |
| [ ] | `DELETE` | `/api/v1/super-admin/notifications/:id` | Bearer | `SUPER_ADMIN` | Super Admin Notification Inbox | Dismiss platform notification |

---

## 19. Centralized Notifications, Alerts & Preferences (`/api/v1/notifications`, `/api/v1/notification-preferences`)

| Status | Method | Endpoint | Auth | Required Role | Frontend Component / Page | Notes / Dev Comments |
| :---: | :---: | :--- | :---: | :---: | :--- | :--- |
| [*] | `GET` | `/api/v1/notifications` | Bearer | Authenticated Tenant User / Customer | `topbar.tsx`, `notification-4.tsx`, `notifications-page.tsx` | Server-side paginated inbox with `category`, `priority`, `isRead`, `branchId`, and `search` filters |
| [*] | `GET` | `/api/v1/notifications/unread-count` | Bearer | Authenticated Tenant User / Customer | `topbar.tsx`, `use-notifications.ts` | Live unread badge count scoped strictly to active tenant & recipient |
| [*] | `GET` | `/api/v1/notifications/:id` | Bearer | Authenticated Tenant User / Customer | `notifications.service.ts` | Single notification details with recipient/tenant ownership enforcement |
| [*] | `PATCH` | `/api/v1/notifications/:id/read` | Bearer | Authenticated Tenant User / Customer | `notification-4.tsx`, `notifications-page.tsx` | Marks individual notification as read |
| [*] | `POST` | `/api/v1/notifications/read-all` | Bearer | Authenticated Tenant User / Customer | `notification-4.tsx`, `notifications-page.tsx` | Marks unread alerts read (optional category/branch scope) |
| [*] | `DELETE` | `/api/v1/notifications/:id` | Bearer | Authenticated Tenant User / Customer | `notification-4.tsx`, `notifications-page.tsx` | Soft-dismisses notification (`isDismissed: true`) |
| [*] | `GET` | `/api/v1/notifications/preferences` & `/api/v1/notification-preferences` | Bearer | Authenticated Tenant User | `notification-preferences-panel.tsx` | Effective user & tenant-default channel/category preferences (`SECURITY` locked ON) |
| [*] | `PATCH` | `/api/v1/notifications/preferences` & `/api/v1/notification-preferences` | Bearer | User (`USER`) / `OWNER`,`ADMIN` (`TENANT_DEFAULT`) | `notification-preferences-panel.tsx` | Updates channel/category/routine-attendance prefs with critical alert protection |
| [*] | `GET` | `/api/v1/notifications/deliveries` | Bearer | `OWNER`, `ADMIN` | `notification-preferences-panel.tsx` | Email delivery history & retry queue status |
| [*] | `POST` | `/api/v1/notifications/deliveries/:id/retry` | Bearer | `OWNER`, `ADMIN` | `notification-preferences-panel.tsx` | Retries failed or retrying outbound email notification |

---

## 20. Manual UPI Payment Collection & Verification (`paymentMethods`, `paymentRequests`, `paymentProofs`, `publicPayment`)

| Status | Method | Endpoint | Auth / Guard | Allowed Roles | Frontend Usage | Notes |
|---|---|---|---|---|---|---|
| [*] | `GET` | `/api/v1/payment-methods` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `payment-methods-panel.tsx`, `payments-page.tsx`, `settings-page.tsx` | Lists business-wide default and branch UPI configurations (`includeInactive`, `branchId`) |
| [*] | `GET` | `/api/v1/payment-methods/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `manual-upi.service.ts` | Single payment method detail with signed static QR view URL |
| [*] | `GET` | `/api/v1/payment-methods/:id/static-qr` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `manual-upi.service.ts` | Streams private static QR image (`Cross-Origin-Resource-Policy: cross-origin`) |
| [*] | `POST` | `/api/v1/payment-methods` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `payment-methods-panel.tsx` | Creates tenant-default or branch UPI configuration (`DYNAMIC` / `STATIC` / `BOTH`) |
| [*] | `PATCH` | `/api/v1/payment-methods/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `payment-methods-panel.tsx` | Updates VPA, display name, QR mode, instructions, branch scope, active status |
| [*] | `POST` | `/api/v1/payment-methods/:id/qr-image` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `payment-methods-panel.tsx` | Uploads/replaces static UPI QR (`multipart/form-data`, magic-byte verified PNG/JPEG/WebP) |
| [*] | `POST` | `/api/v1/payment-methods/:id/deactivate` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `payment-methods-panel.tsx` | Deactivates payment method config |
| [*] | `GET` | `/api/v1/payment-requests` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `payments-page.tsx`, `customer-modals.tsx` | Lists customer UPI payment links with status/branch/customer/invoice filtering |
| [*] | `GET` | `/api/v1/payment-requests/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `manual-upi.service.ts` | Payment request detail and linked proof submissions |
| [*] | `POST` | `/api/v1/payment-requests` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `invoice-modals.tsx`, `customer-modals.tsx`, `payments-page.tsx` | Generates/rotates SHA-256 payment link for an invoice and sends request email |
| [*] | `POST` | `/api/v1/payment-requests/:id/resend` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `payments-page.tsx`, `customer-modals.tsx` | Resends (and optionally rotates) customer payment link email |
| [*] | `POST` | `/api/v1/payment-requests/:id/cancel` | Bearer | `OWNER`, `ADMIN`, `MANAGER` | `payments-page.tsx` | Cancels an active payment request link |
| [*] | `GET` | `/api/v1/payment-proofs` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `payments-page.tsx` | Verification queue & summary metrics (`pendingCount`, `underReviewCount`, `approvedCount`, `rejectedCount`) |
| [*] | `GET` | `/api/v1/payment-proofs/:id` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `payment-verification-modals.tsx` | Proof metadata, invoice remaining balance, short-lived signed screenshot URL |
| [*] | `GET` | `/api/v1/payment-proofs/:id/screenshot` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `RECEPTIONIST`, `ACCOUNTANT` | `manual-upi.service.ts` | Streams stored customer payment screenshot |
| [*] | `POST` | `/api/v1/payment-proofs/:id/under-review` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `ACCOUNTANT` | `payment-verification-modals.tsx` | Moves proof into `UNDER_REVIEW` status |
| [*] | `POST` | `/api/v1/payment-proofs/:id/approve` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `ACCOUNTANT` | `payment-verification-modals.tsx` | Approves verified integer-paise amount, records official payment/receipt via `PaymentService.recordManualPayment`, updates invoice/link |
| [*] | `POST` | `/api/v1/payment-proofs/:id/reject` | Bearer | `OWNER`, `ADMIN`, `MANAGER`, `ACCOUNTANT` | `payment-verification-modals.tsx` | Rejects proof with required reason and keeps payment link active for resubmission |
| [*] | `GET` | `/api/v1/public/payment/:token` | Public + Rate Limiter | Public Token Holder | `src/app/pay/[token]/page.tsx` | Validates SHA-256 token hash and returns invoice balance, `upi://pay` URI, signed static QR URL, and proof status |
| [*] | `POST` | `/api/v1/public/payment/:token/proof` | Public + Upload Rate Limiter | Public Token Holder | `src/app/pay/[token]/page.tsx` | Submits screenshot proof + optional UTR/amount/note |
| [*] | `POST` | `/api/v1/public/payment/:token/proof/:proofId/resubmit` | Public + Upload Rate Limiter | Public Token Holder | `src/app/pay/[token]/page.tsx` | Resubmits screenshot proof on the same link after rejection |
| [*] | `GET` | `/api/v1/public/payment/media/:signedToken` | Public + Rate Limiter + HMAC | Signed URL Holder | `src/app/pay/[token]/page.tsx`, `payment-verification-modals.tsx` | Serves short-lived HMAC-SHA256 signed private screenshot/QR image |

