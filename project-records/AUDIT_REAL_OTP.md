# RaktSetu — Phase 1 Audit & Signed-Off Phase 2 Design Plan

**Date:** 2026-12-01  
**Status:** **Phase 1 Signed Off — Ready for Phase 2 Implementation**  
**Scope:** Pre-implementation code audit & locked Phase 2 architecture covering In-Process Wave Scheduling (zero Redis/BullMQ), Real Cryptographic OTP + Multi-Provider Notifications + Guided Demo Sandbox, Auth/JWT/Cookie/RBAC fixes, Request/Acceptance concurrency fixes, and Deployment alignment.  
**Constraint:** No application source code was modified in Phase 1; this document is the authoritative Phase 2 implementation specification.

---

## 1. Confirmed Architecture Decisions (Locked for Phase 2)

### Decision 1 — In-Process Wave Scheduler (Zero Redis / Zero BullMQ)
The user has **confirmed Option B: In-Process Wave Scheduler (`server/src/services/waveService.ts`) backed by MongoDB state & `nextWaveAt` recovery, with zero Redis/BullMQ dependency**.

| Component | Blueprint (`RaktSetu_Project_Blueprint.pdf`) | Current Codebase (`HEAD` `591dd1e`) | Locked Phase 2 Architecture |
| :--- | :--- | :--- | :--- |
| **Queue & Cache** | BullMQ on Redis | Removed (`bullmq`, `ioredis`, `rate-limit-redis` absent from `server/package.json`) | **Zero Redis/BullMQ.** All OTP challenges, refresh tokens, and wave schedules persist in **MongoDB** (with TTL indexes & atomic `findOneAndUpdate`). |
| **Worker Process** | Separate `server/src/worker.ts` | Deleted (`npm start` runs `node dist/server.js`) | **Single-process API + scheduler** (`server/src/server.ts`), augmented by `node-cron` (already installed in `server/package.json:28`) for periodic backup sweeps. |
| **Wave Escalation** | Delayed BullMQ jobs (`wave:{id}:{n}`) | In-memory `setTimeout` Maps in `waveService.ts:15-16` + broken `resumeActiveRequests()` | **Hybrid In-Process + MongoDB Recovery:** `setTimeout` for sub-minute responsiveness + persisted `nextWaveAt` / `lastWaveDispatchedAt` on `RequestModel` + atomic wave-claim guard + `resumeActiveRequests()` + `node-cron` backup sweep. |
| **SSE Fan-Out** | Redis Pub/Sub | In-memory `Map<string, SSEClient>` in `sseManager.ts:14` | **In-memory `SSEManager`** with 25s `: ping\n\n` keep-alive heartbeats (single-instance Render compatible) + `VITE_API_URL`-prefixed `EventSource` URL on client. |
| **State Machine** | Single `transitionRequestState()` with optimistic `version` | `server/src/services/stateMachine/transition.ts` exists but is unused | **Enforce `transitionRequestState()` / atomic `version` updates** across `waveService.ts` and `requestController.ts`. |

> **Documentation & Infra Alignment Required in Phase 2:**
> - Remove stale `redis` and `worker` (`node dist/worker.js`) services from `docker-compose.prod.yml` (lines 28–45, 82–110) and `REDIS_*` env vars.
> - Update `client/src/pages/HomePage.tsx:203` (*"BullMQ automatically escalates..."*), `README.md`, and `WEBSITE_STRUCTURE.md` to accurately reflect the **In-Process MongoDB-Backed Wave Scheduler**.

### Decision 2 — Real Cryptographic OTP + Zero-Credential Provider Matrix + Guided Demo Sandbox
Following portfolio & free-tier verification research, the system will **completely remove hardcoded `'123456'` and the in-memory `otpStore` Map**, replacing them with a **Dual-Mode Portfolio Architecture**:

1. **Mode A — Real Production Auth (`/api/v1/auth/otp/*`):**
   - Always generates a cryptographic 6-digit code via `crypto.randomInt(100000, 1000000).toString()`, stores only its HMAC-SHA-256 hash in a MongoDB TTL collection (`OtpChallenge`), enforces a 60s per-phone resend cooldown and 5-attempt lockout, **never** returns the OTP in HTTP JSON, and dispatches via `INotificationProvider.sendOtp(...)`.
   - Supported providers (all zero-credit-card compatible):
     - **`whatsapp_cloud` (`WhatsAppCloudProvider.ts`)**: Meta WhatsApp Cloud API free `+1 555` test number. **Verified constraints:** limited to **5 manually verified test recipient numbers** (error `131030` otherwise), default dashboard token expires every **24h** (requires a permanent System User token in Meta Business Portfolio), and OTPs require an **`AUTHENTICATION` category template** (`WHATSAPP_OTP_TEMPLATE_NAME`; live non-test-number auth templates are billed per message).
     - **`twilio` (`TwilioProvider.ts`)**: Twilio WhatsApp Sandbox (`+1 415 523 8886`). **Verified constraints:** free trial needs no credit card and includes **100 free messages**, **expires after 30 days**, capped at **5 verified numbers**, recipients must text `join <keyword>` and re-join every **72 hours** (error `63015`), throttled to ~1 msg / 3s.
     - **`email` (`EmailProvider.ts` — optional fallback)**: **Brevo HTTP API** (300 emails/day free forever, no credit card, works without a custom domain initially) or **Gmail SMTP via Nodemailer** (App Password, $0, verify Render outbound SMTP ports 465/587). *Note: Resend's free `onboarding@resend.dev` sender blocks delivery to any email other than the account owner's unless a custom domain is verified.*
     - **`mock` (`MockProvider.ts`)**: Zero-credential **"WhatsApp Sandbox Simulator"** for local dev, automated Vitest suites, and isolated demo sessions.
2. **Mode B — Interactive "Try Guided Demo" Tour (`/api/v1/demo/*`, strictly gated by `DEMO_MODE=true`):**
   - Because both Meta (5-number allowlist) and Twilio (`join <keyword>` every 72h + 30-day expiry) block arbitrary visitors/recruiters from receiving real WhatsApp OTPs, a recruiter hitting the live site must not hit a dead wall—nor should real auth ever fall back to `'123456'`.
   - **Solution:** A dedicated one-click **"Try Guided Demo"** mode that creates an **isolated ephemeral demo session** (`isDemo: true`, scoped exclusively to `isSeeded: true` synthetic donors and `isDemo: true` requests) paired with an **in-app Simulated WhatsApp Drawer**. The drawer displays the real generated OTP *only* for that isolated demo session (never for real phone numbers), live Wave 1–4 WhatsApp alert cards, and a **"Reply YES (Simulate Donor)"** action wired through the real atomic acceptance and SSE pipeline.

---

## 2. Current Codebase Audit (Every Gap Found)

### 2.1 Where Demo OTP (`123456`) Is Generated, Accepted & Displayed
- **Server:**
  1. `server/src/controllers/authController.ts:24-25`: `const isDemo = process.env.DEMO_MODE === 'true' || process.env.NODE_ENV === 'development';` hardcodes `'123456'` and falls back to `Math.random()` instead of `crypto.randomInt`.
  2. `server/src/controllers/authController.ts:33`: Logs plaintext OTP to stdout (`console.log(\`[AuthService] OTP for ${phone} is: ${code}\`)`).
  3. `server/src/controllers/authController.ts:35-39`: Returns `demoOtp` in HTTP JSON and **never** calls `getNotificationProvider()`.
  4. `server/tests/integration/requestLifecycle.test.ts:85-88, 105`: Hardcodes `code: '123456'`.
- **Client:**
  1. `client/src/App.tsx:43, 79`: Unconditionally displays `Demo OTP: 123456` and `Fast Wave Dispatch (6s)`.
  2. `client/src/pages/CreateRequestPage.tsx:75, 95-96, 415, 420`: Pre-fills `'123456'`, displays `Demo OTP is 123456`, and `catch { setOtpSent(true); }` silently treats failed `sendOtp` requests as success.
  3. `client/src/pages/DonorOnboardingPage.tsx:47, 72-73, 240, 245`: Pre-fills `'123456'`, shows `Demo: 123456`, and silently bypasses `sendOtp` errors.
  4. `client/src/pages/AdminPage.tsx:15-21`: Auto-calls `sendOtp('+919999999999')` and `verifyOtp({ ..., code: '123456', role: 'admin' })` on mount without user interaction, and stores token in `localStorage` under `raktsetu_admin_token` while `client/src/services/api.ts:18` only reads `raktsetu_token`.

### 2.2 Auth, OTP Storage, Cookies, CORS & RBAC Gaps
1. **Volatile & Unprotected OTP Store (`authController.ts:7, 27-67`):** In-memory `Map` is lost on Render spin-down/restart, stores plaintext OTPs, and `sendOtp` overwrites the entry with `attempts: 0` (no resend cooldown; resending resets the 5-attempt brute-force counter).
2. **Role Self-Escalation (`authController.ts:17, 78`):** `verifyOtpSchema` allows `role: z.enum(['requester', 'donor', 'admin']).optional()` and `User.create` assigns `role || 'requester'`. Any caller can self-assign `role: 'admin'`.
3. **Hardcoded Fallback JWT Secrets (`authController.ts:88-89`, `middlewares/auth.ts:18, 46`):** Default string secrets are active even when `NODE_ENV === 'production'`.
4. **Cross-Site Refresh Cookie & Missing Auth Endpoints (`authController.ts:95-100`, `authRoutes.ts`):**
   - `sameSite: 'strict'` prevents refresh cookies from being sent across split Vercel (`client`) $\leftrightarrow$ Render (`server`) origins.
   - `authRoutes.ts` only mounts `/otp/send` and `/otp/verify`—there is **no** `POST /auth/refresh`, `POST /auth/logout`, or `GET /auth/me`, and refresh tokens have no DB persistence/revocation/rotation.
5. **Proxy & CORS Bypass (`app.ts:13-32, 38-52`):**
   - Missing `app.set('trust proxy', 1)` breaks `express-rate-limit` client IP isolation behind Render's proxy (all users share one rate-limit bucket) and prevents `secure: true` cookies behind TLS termination.
   - `app.ts:28` unconditionally returns `callback(null, true)` for **all** origins even when not in `allowedOrigins`, bypassing `CLIENT_ORIGIN`.
6. **Missing Admin Stats Endpoint & Query Mismatch (`adminRoutes.ts`, `adminController.ts:13`, `client/src/services/api.ts:55`, `AdminPage.tsx:100-102`):**
   - `api.ts:55` calls `GET /api/v1/admin/stats`, which does not exist in `adminRoutes.ts`.
   - `AdminPage.tsx` checks `state === 'ACTIVE'` (not in `RequestState`) and `riskScore >= 0.8` whereas `adminController.ts:13` queries `riskScore: { $gte: 50 }`.

### 2.3 In-Process Wave Scheduler (`waveService.ts`) & Request Lifecycle (`requestController.ts`) Gaps
1. **No `nextWaveAt` / `lastWaveDispatchedAt` Persistence (`Request.ts`):** `RequestModel` only persists `currentWave`, `radiusKm`, `expiresAt`.
2. **Duplicate Wave Re-Dispatch on Restart (`waveService.ts:236-254`):** `resumeActiveRequests()` immediately calls `triggerWave(req._id.toString(), currentWave || 1)` on every active request at startup. If Wave 1 already ran before a restart/spin-down, restarting re-dispatches Wave 1 (duplicate notifications, SSE events, audit logs) instead of waiting until `nextWaveAt` to run `currentWave + 1`.
3. **No Missed-Expiry or Missed-Wave Sweep (`waveService.ts:238-241`):** `resumeActiveRequests()` filters `expiresAt: { $gt: new Date() }`, leaving requests that expired while Render was asleep stuck in `OPEN`/`MATCHING`/`PARTIALLY_FULFILLED` forever. `node-cron` (`server/package.json:28`) is installed but unused.
4. **Race / Duplicate Wave Execution & Timer Leaks (`waveService.ts:38-68, 170-201, 207-231`):**
   - `triggerWave` reads and calls `request.save()` without an atomic guard (`currentWave < waveNumber` / `transitionRequestState`), allowing concurrent triggers (timer + cron/startup) to run the same wave twice.
   - `activeWaveTimers.set(...)` and `activeExpiryTimers.set(...)` overwrite existing handles without calling `clearTimeout` first.
   - Demo auto-simulate timer (`waveService.ts:171`) is not tracked in any Map and cannot be cancelled if the request is closed/fulfilled within 3.5s.
   - `NotificationModel.create` (`waveService.ts:110-138`) does not increment `Donor.stats.notified`, and failed sends leave `status: 'QUEUED'` while still excluding the donor from future waves (`candidateQuery.ts:36-38`).
   - `waveService.ts:131` uses `process.env.CLIENT_URL` instead of `CLIENT_ORIGIN`.
5. **Open Donor Fallback & Double-Acceptance Bugs (`requestController.ts:176-248, 356-458`, `requestRoutes.ts:21`):**
   - `acceptRequest` (`lines 185-190`) falls back to `Donor.findOne({ bloodGroup: { $in: compatibleGroups } })` when unauthenticated, allowing anyone to accept as an arbitrary donor. Passing `?donor=<id>` also lacks a signed token or auth check.
   - `acceptRequest` increments `unitsConfirmed` **before** upserting `Acceptance` (`lines 198-239`), so the same donor accepting twice increments `unitsConfirmed` twice.
   - `acceptRequest` (`lines 216-223`) mutates `.state` and calls `.save()` outside an atomic conditional update / `transitionRequestState()`, allowing concurrent acceptances to overwrite `'FULFILLED'` back to `'PARTIALLY_FULFILLED'`.
   - `executeSimulatedAcceptance` (`lines 369-410`) always picks the first matching donor (`Donor.findOne`), causing multi-unit demo requests to accept the same donor repeatedly, and fails to call `cancelRequestTimers(id)` when `FULFILLED`.
   - `POST /api/v1/requests/:id/simulate-accept` (`requestRoutes.ts:21`) has **no** `DEMO_MODE === 'true'` guard.
6. **SSE Proxy Dropouts & Relative URL (`sseManager.ts`, `LiveDashboardPage.tsx:176`):**
   - `sseManager.ts` sends no periodic heartbeat (`: ping\n\n`), causing Render/Caddy reverse proxies to close idle streams.
   - `LiveDashboardPage.tsx:176` uses relative `/api/v1/requests/${request.id}/stream` instead of `import.meta.env.VITE_API_URL`, breaking SSE on split Vercel + Render deployments.
7. **Seeded Donor Safety & Env Standardization (`seedDonors.ts`, `User.ts`, `Donor.ts`, `.env.example`):**
   - Synthetic donors (`+919xxxxxxxxx`) have no `isSeeded` flag, risking real WhatsApp alerts to random strangers if `NOTIFICATION_PROVIDER` is `whatsapp_cloud` or `twilio`.
   - `server/.env.example` only lists 5 variables and uses mismatched names (`MONGO_URI`, `JWT_SECRET`, `CLIENT_URL` vs `MONGODB_URI`, `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`, `CLIENT_ORIGIN`).
8. **Notification Stubs & Webhook Security (`WhatsAppCloudProvider.ts:69-75`, `webhookController.ts:13-45, 112-115`, `app.ts:34`):**
   - `WhatsAppCloudProvider` stubs `sendWaitlistAlert` and `sendPromotionAlert` as no-ops.
   - `app.ts:34` `express.json()` discards `rawBody`; `webhookController.ts:42` passes parsed `req.body` to `verifyMetaSignature`, and `line 15` fails open if `x-hub-signature-256` is missing.
   - Inbound `'YES'` replies (`webhookController.ts:112-115`) update `NotificationModel` but never invoke atomic acceptance.

*(Note: `server/src/routes/donorRoutes.ts:16` already enforces `requireAuth` on `DELETE /api/v1/donors/me`; no change needed there.)*

### 2.4 Every Location Where UI Displays Hardcoded / Mismatched Claims
| File & Lines | Displayed Text / Claim | Issue vs. Backend |
| :--- | :--- | :--- |
| `client/src/App.tsx:43, 79` | `Fast Wave Dispatch (6s) · Demo OTP: 123456 · 5,000 Donors` | Hardcoded; shown unconditionally even when `DEMO_MODE=false` |
| `client/src/App.tsx:112, 127` | `Under 60-second dispatch...` / `In-Memory Timers` | Unmeasured `<60s` claim; footer vs. `HomePage` mismatch |
| `client/src/pages/HomePage.tsx:23, 24, 75` | `5,000+` / `<60s` | Hardcoded; does not query live stats or distinguish seeded donors |
| `client/src/pages/HomePage.tsx:189-192` | W1 `0m`, W2 `+15m`, W3 `+30m`, W4 `+60m` | Mismatches `waves.ts:15-18` (Critical `0/10/20/35m`; Urgent `0/20/40/70m`) |
| `client/src/pages/HomePage.tsx:203` | `BullMQ automatically escalates... within 2 hours` | References removed BullMQ |
| `client/src/pages/LiveDashboardPage.tsx:317-335, 364-373` | `Fast Wave Search Active` / `every 6 seconds` / `⚡ Accept as Donor Now` | Shown unconditionally regardless of `DEMO_MODE` |
| `client/src/pages/AdminPage.tsx:100-102` | `state === 'ACTIVE'` / `riskScore >= 0.8` | Backend uses `OPEN \| MATCHING \| VERIFYING` & `riskScore >= 50` |

---

## 3. Exact Phase 2 Design Plan (Issue-Free Implementation Spec)

### 3.1 Environment & Startup Fail-Fast (`server/src/config/env.ts` & `.env.example`)
Create a centralized validated env loader imported first in `server.ts` / `app.ts`:
- **Canonical variables:** `PORT`, `NODE_ENV`, `MONGODB_URI` (fallback `MONGO_URI` for backwards compat), `CLIENT_ORIGIN` (comma-separated allowlist), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET`, `DONOR_ACTION_TOKEN_SECRET`, `ADMIN_PHONES` (comma-separated E.164 list), `DEMO_MODE` (`'true' | 'false'`, default `'false'`), `FAST_FORWARD_WAVE_SECONDS` (default `6`), `NOTIFICATION_PROVIDER` (`'mock' | 'whatsapp_cloud' | 'twilio' | 'sms' | 'email'`), `OTP_PROVIDER` (optional override; defaults to `NOTIFICATION_PROVIDER`), `COOKIE_SAME_SITE` (optional override; defaults to `'none'` in production, `'lax'` in dev/test).
- **Provider variables:**
  - Meta: `WHATSAPP_CLOUD_API_URL`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_OTP_TEMPLATE_NAME` (default `'otp_verification'`), `WHATSAPP_WAITLIST_TEMPLATE_NAME`, `WHATSAPP_PROMOTION_TEMPLATE_NAME`.
  - Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `TWILIO_SMS_NUMBER`.
  - Email (optional): `EMAIL_PROVIDER` (`'brevo' | 'smtp'`), `BREVO_API_KEY`, `EMAIL_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`.
- **Fail-fast rule:** When `NODE_ENV === 'production'`, throw at boot if `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, or `OTP_HMAC_SECRET` are missing or `< 32` chars, or if `CLIENT_ORIGIN` is unset. In `development`/`test`, generate ephemeral per-process random fallback secrets if unset (never hardcoded strings in source).
- Update `server/.env.example` to document every canonical variable cleanly with empty placeholders.

### 3.2 MongoDB OTP Schema & Auth/Cookie/RBAC Fixes
1. **New Model — `server/src/models/OtpChallenge.ts`:**
   - Fields:
     - `phone: string` (`required`, `unique: true`, `index: true`)
     - `codeHash: string` (`required` — `crypto.createHmac('sha256', OTP_HMAC_SECRET).update(\`${phone}:${code}\`).digest('hex')`)
     - `attempts: number` (`default: 0`)
     - `lockedUntil: Date | null` (`default: null`)
     - `resendAvailableAt: Date` (`required`)
     - `expiresAt: Date` (`required`)
     - `purpose: 'auth' | 'demo'` (`default: 'auth'`)
   - **Indexes:** `{ expiresAt: 1 }` with `{ expireAfterSeconds: 0 }` (MongoDB TTL auto-cleanup).
   - **Cooldown & Lockout Rules (preserving attempts across resends):**
     - `POST /api/v1/auth/otp/send`:
       1. Check existing `OtpChallenge` for `phone`.
       2. If `lockedUntil && lockedUntil > now`, return `429` with `retryAfterSeconds`.
       3. If `resendAvailableAt > now`, return `429` with `retryAfterSeconds` (60s per-phone cooldown).
       4. Generate `code = crypto.randomInt(100000, 1000000).toString()`, compute `codeHash`.
       5. Upsert `OtpChallenge`: `$set: { codeHash, expiresAt: now + 5m, resendAvailableAt: now + 60s }`, **without resetting `attempts` or clearing `lockedUntil`**.
       6. Dispatch via `getOtpProvider().sendOtp({ toPhone: phone, code, ttlMinutes: 5 })`. If dispatch fails (`!result.success`), return `502` (do not swallow errors, and never return `demoOtp` in `/api/v1/auth/otp/send`).
       7. Never log the plaintext OTP in `NODE_ENV === 'production'`.
     - `POST /api/v1/auth/otp/verify`:
       1. Load `OtpChallenge` for `phone`. If missing or `expiresAt <= now`, return `400`.
       2. If `lockedUntil && lockedUntil > now`, return `429` (*"Too many failed attempts. Please wait 15 minutes."*).
       3. Compute `expectedHash` and compare via `crypto.timingSafeEqual`.
       4. On mismatch: atomically `$inc: { attempts: 1 }`; if updated `attempts >= 5`, set `lockedUntil = now + 15m` and return `429`; else return `400`.
       5. On match: `deleteOne({ _id: challenge._id })` (single-use OTP).

2. **New Model — `server/src/models/RefreshToken.ts` & Auth Endpoints (`authRoutes.ts`, `authController.ts`):**
   - Fields: `tokenHash` (`unique`, SHA-256), `userId` (`ref: 'User'`, `index: true`), `familyId` (`string`, `index: true`), `revokedAt` (`Date | null`), `expiresAt` (`Date`, TTL index `{ expireAfterSeconds: 0 }`).
   - Cookie helper:
     - `httpOnly: true`, `secure: isProd`, `sameSite: process.env.COOKIE_SAME_SITE || (isProd ? 'none' : 'lax')`, `path: '/api/v1/auth'`, `maxAge: 7 * 24 * 60 * 60 * 1000`.
   - Endpoints:
     - `POST /api/v1/auth/otp/send`: per-phone cooldown + real cryptographic OTP + `INotificationProvider.sendOtp`.
     - `POST /api/v1/auth/otp/verify`: verifies OTP, strips `'admin'` from `verifyOtpSchema` (`role: z.enum(['requester', 'donor']).optional()`), assigns `'admin'` **only** if `phone` is in `ADMIN_PHONES` allowlist (or existing user already has `role === 'admin'`), issues 15m `accessToken` + creates `RefreshToken` family + sets refresh cookie.
     - `POST /api/v1/auth/refresh`: reads `req.cookies.refreshToken`, verifies JWT + looks up `tokenHash`. If `revokedAt` is set (reuse detected!), revokes entire `familyId` and clears cookie (`401`). Otherwise marks old token `revokedAt = now`, issues new `accessToken` + rotated `RefreshToken` in same `familyId`, sets new cookie.
     - `POST /api/v1/auth/logout`: revokes `req.cookies.refreshToken` if present and clears cookie (`200`).
     - `GET /api/v1/auth/me` (`requireAuth`): returns sanitized user profile.

3. **CORS, Proxy & Admin Fixes (`app.ts`, `adminRoutes.ts`, `adminController.ts`, `AdminPage.tsx`):**
   - `app.ts`: Add `app.set('trust proxy', 1)` before rate limiters; fix CORS callback to **reject** unknown origins (`return callback(new Error('Origin not allowed by CORS'))`) instead of `return callback(null, true)`; capture `rawBody` in `express.json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } })`; update `/health` to report MongoDB connection state (`mongoose.connection.readyState === 1`).
   - Add `GET /api/v1/config/public`: returns `{ demoMode: isDemoMode(), notificationProvider, waveScheduleSummary, activeDonorCount }` (live DB count separating real vs. seeded donors) so UI never hardcodes `DEMO_MODE` or `5,000+` stats.
   - `adminRoutes.ts` & `adminController.ts`: add `GET /api/v1/admin/stats` (`requireAuth`, `requireRole('admin')`) returning counts of open/matching/flagged requests, donors (real vs seeded), and banned users.
   - `AdminPage.tsx`: remove auto-login with `'123456'` and `raktsetu_admin_token`; require real admin OTP sign-in (or Guided Demo admin view only when `demoMode === true` via explicit demo login), use `raktsetu_token`, and fix status/riskScore queries (`riskScore >= 50`, `OPEN | MATCHING | VERIFYING`).

### 3.3 `INotificationProvider.sendOtp`, Provider Updates & Seeded Donor Guard
1. **`server/src/services/notifications/NotificationProvider.ts`:**
   - Add `SendOtpOptions { toPhone: string; code: string; ttlMinutes: number }` and `sendOtp(options: SendOtpOptions): Promise<NotificationResult>` to `INotificationProvider`.
2. **Provider Implementations:**
   - `MockProvider.ts`: records `{ toPhone, type: 'OTP', payload: { code, ttlMinutes }, sentAt }` in `dispatched` (enabling Vitest tests & isolated demo drawer to read the real generated code).
   - `TwilioProvider.ts`: sends WhatsApp body `Your RaktSetu verification code is ${code}. It expires in ${ttlMinutes} minutes. Do not share this code.`
   - `WhatsAppCloudProvider.ts`: implements `sendOtp` using Meta `AUTHENTICATION` template (`WHATSAPP_OTP_TEMPLATE_NAME`, body param + `url` copy-code button parameter), and implements real template calls in `sendWaitlistAlert` & `sendPromotionAlert` (replacing the no-op stubs at lines 69–75).
   - `SmsProvider.ts`: sends SMS OTP body.
   - `EmailProvider.ts` (optional, when `EMAIL_PROVIDER` / `BREVO_API_KEY` or SMTP configured): sends OTP via Brevo HTTPS API or Nodemailer SMTP.
3. **Seeded Donor Safety Guard (`User.ts`, `Donor.ts`, `seedDonors.ts`, `waveService.ts`, `candidateQuery.ts`):**
   - Add `isSeeded: { type: Boolean, default: false, index: true }` to `User` and `Donor` schemas; set `isSeeded: true` in `seedDonors.ts`.
   - **Rule:** When `waveService.ts` dispatches to a donor with `isSeeded === true` (or when `request.isDemo === true`), dispatch **must** route through `MockProvider` (or the in-app Guided Demo drawer) and **never** invoke `TwilioProvider`, `WhatsAppCloudProvider`, or `SmsProvider`.
   - In non-demo production requests (`isDemo === false`), `candidateQuery.ts` excludes `isSeeded: true` donors unless `DEMO_MODE === 'true'` and explicitly requested for demo simulation.

### 3.4 In-Process Wave Scheduler (`waveService.ts`), Render Spin-Down Recovery & Duplicate-Wave Prevention
1. **Schema Additions (`server/src/models/Request.ts`):**
   - Add `nextWaveAt?: Date`, `lastWaveDispatchedAt?: Date`, `isDemo: { type: Boolean, default: false, index: true }`.
   - Add compound index `{ state: 1, nextWaveAt: 1 }` alongside `{ state: 1, expiresAt: 1 }`.
2. **Atomic Wave Claim & State Transitions (`waveService.ts`):**
   - Replace `request.state = ...; await request.save()` with:
     - First transition `OPEN -> MATCHING` via `transitionRequestState({ requestId, targetState: 'MATCHING', actor: 'SYSTEM_WAVE_SCHEDULER' })` when `currentWave === 0`.
     - Atomic wave claim via `RequestModel.findOneAndUpdate({ _id: requestId, currentWave: { $lt: waveNumber }, state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }, expiresAt: { $gt: now } }, { $set: { currentWave: waveNumber, radiusKm: config.radiusKm, lastWaveDispatchedAt: now, nextWaveAt }, $inc: { version: 1 } }, { new: true })`.
     - If `findOneAndUpdate` returns `null`, a concurrent timer/startup/cron already claimed `waveNumber` $\rightarrow$ **return immediately (zero duplicate notifications)**.
   - Compute `nextWaveAt = nextWaveConfig ? new Date(Date.now() + delayMs) : undefined` **before** scheduling the `setTimeout`.
   - Always call `clearWaveTimer(requestId)` before `activeWaveTimers.set(...)`, `clearExpiryTimer(requestId)` before `activeExpiryTimers.set(...)`, and track demo auto-simulate timers in `activeAutoSimTimers: Map<string, NodeJS.Timeout>` so `cancelRequestTimers(requestId)` clears all three.
   - On notification dispatch: increment `Donor.stats.notified` on successful send; if `sendBloodRequestAlert` fails, mark `NotificationModel.status = 'FAILED'` (do not leave stuck in `'QUEUED'`). Fix `requestLink` base URL to use `CLIENT_ORIGIN` (first allowed origin).
3. **Render Free-Tier Spin-Down Recovery & `node-cron` Backup Sweeper (`waveService.ts`, `server.ts`):**
   - `resumeActiveRequests()` on startup:
     1. **Step A (Overdue Expirations):** Find all requests with `state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }` and `expiresAt <= now`; transition each via `transitionRequestState(..., targetState: 'EXPIRED')`, cancel timers, and emit `REQUEST_EXPIRED` SSE.
     2. **Step B (Active Non-Expired Requests):** For each request with `expiresAt > now`:
        - Schedule `scheduleRequestExpiry(id, req.expiresAt)`.
        - If `currentWave === 0`: trigger Wave `1` immediately.
        - Else if `currentWave < 4` and `nextWaveAt`:
          - Compute `remainingMs = Math.max(0, req.nextWaveAt.getTime() - Date.now())`.
          - Schedule `setTimeout` for `currentWave + 1` after `remainingMs` (fires immediately if `nextWaveAt` passed during Render sleep, **never re-firing `currentWave`**!).
   - **Backup `node-cron` job (`startSchedulerCron()` in `waveService.ts`, started in `server.ts` after `resumeActiveRequests()`):**
     - Runs every 30 seconds (`*/30 * * * * *`): sweeps overdue `expiresAt <= now` requests and any active request with `currentWave < 4 && nextWaveAt <= now` whose in-memory timer may have been missed (safe because of the atomic `currentWave: { $lt: waveNumber }` claim!). Stopped cleanly in `gracefulShutdown`.

### 3.5 Strict `DEMO_MODE` Gating, Guided Demo Sandbox & Request/Webhook Fixes
1. **Isolated Guided Demo Routes (`server/src/routes/demoRoutes.ts` mounted only when `DEMO_MODE === 'true'`):**
   - `POST /api/v1/demo/session`: creates an isolated ephemeral demo `User` (`isDemo: true`, `isSeeded: false`) + returns a short-lived demo access token + simulated OTP shown inside the client's **Simulated WhatsApp Drawer**.
   - `GET /api/v1/demo/messages/:requestId`: returns the simulated WhatsApp messages dispatched by `MockProvider` / demo log for that demo request so the drawer displays Wave 1–4 alerts live.
   - `POST /api/v1/demo/requests/:id/simulate-accept`: replaces unguarded `/requests/:id/simulate-accept` (or gates `/requests/:id/simulate-accept` strictly on `DEMO_MODE === 'true'` + `request.isDemo === true`).
   - `executeSimulatedAcceptance`: excludes donors who already have an `Acceptance` for `requestId` (fixes multi-unit duplicate-donor bug), increments `unitsConfirmed` atomically, transitions via `transitionRequestState`, and calls `cancelRequestTimers(id)` when `FULFILLED`.
   - `waveService.ts` auto-simulate (`lines 169-184`): runs **only** when `DEMO_MODE === 'true'` **and** `request.isDemo === true`.
2. **Secure `acceptRequest` & Concurrency-Safe State (`requestController.ts`):**
   - Remove the open `Donor.findOne(...)` random fallback (`lines 185-190`). Require `req.user` (with `Donor` profile) OR a valid HMAC-signed `donorActionToken` (`?token=...` embedded in `requestLink`, verified with `DONOR_ACTION_TOKEN_SECRET`, bound to `{ requestId, donorId }`).
   - Prevent double-acceptance by checking/creating `Acceptance` guard before (or rolling back if `Acceptance` already exists for `{ requestId, donorId }`) incrementing `unitsConfirmed`.
   - Replace `.state = ...; await .save()` with atomic conditional updates (`unitsConfirmed >= unitsNeeded` $\rightarrow$ `FULFILLED`, else `PARTIALLY_FULFILLED`) + audit event (`transitionRequestState` semantics with `version` bump) so concurrent acceptances cannot downgrade `'FULFILLED'` to `'PARTIALLY_FULFILLED'`.
3. **Webhook & SSE Fixes (`webhookController.ts`, `sseManager.ts`):**
   - `verifyMetaSignature`: use `(req as any).rawBody`, fail closed (`return false`) when `WHATSAPP_APP_SECRET` is set and `x-hub-signature-256` is missing.
   - Inbound `'YES'` reply: route to shared atomic acceptance helper (`acceptByDonorForRequest(requestId, donor._id)`) instead of only updating `NotificationModel`.
   - `sseManager.ts`: add 25s interval writing `: ping\n\n` to connected clients and clean up closed streams.
4. **Client Updates (`client/src/`):**
   - Fetch `/api/v1/config/public` on app boot; hide all Demo OTP/6s pills and simulate buttons unless `demoMode === true`.
   - Add `"Try Guided Demo"` CTA + **Simulated WhatsApp Drawer** component (showing demo OTP + live wave messages + 1-click donor reply) while keeping Real Login / Request / Onboarding flows strictly wired to real `/api/v1/auth/otp/*` without pre-filling `'123456'` or swallowing API errors.
   - Fix `LiveDashboardPage.tsx:176` `sseUrl` to use `import.meta.env.VITE_API_URL`, and fix `HomePage.tsx:189-203` wave timings & scheduler text.
   - Update `server/tests/integration/requestLifecycle.test.ts` (and add new unit/integration tests for OTP TTL/cooldown/lockout, refresh rotation, RBAC admin block, atomic wave recovery, and double-accept prevention) to read OTPs from `MockProvider.dispatched`.

---

## 4. Phase 1 Sign-Off Checklist

- [x] In-Process Wave Scheduler (`waveService.ts` + MongoDB `nextWaveAt` + `node-cron` backup sweep, zero Redis/BullMQ) locked in with Render free-tier spin-down recovery & duplicate-wave prevention.
- [x] Zero-credential OTP & provider strategy verified (Meta WhatsApp Cloud 5-recipient / 24h token / `AUTHENTICATION` template constraints, Twilio 100-msg / 30d / 72h `join` constraints, Brevo/SMTP email fallback, `MockProvider` sandbox).
- [x] Dual-Mode Portfolio Architecture specified (Real SHA-256 MongoDB TTL OTP auth + `DEMO_MODE`-gated Guided Demo Sandbox with Simulated WhatsApp Drawer).
- [x] Full codebase audit completed across `server/src/` and `client/src/`, with all auth, cookie, CORS, RBAC, concurrency, webhook, seeded-donor, and UI gaps mapped to exact Phase 2 fixes.

**Phase 1 is 100% signed off and ready for Phase 2 implementation.**

---

## 5. Phase 4 Addendum — Official Free-Tier Redis Verification & MongoDB Reconciliation Fallback

During Phase 4 deployment hardening, we re-verified official free-tier Redis offerings against BullMQ's architectural requirements (`maxmemory-policy=noeviction`, blocking connections, and stall-check polling):

1. **Render Key Value (Free Tier):**
   - Strictly capped at **25 MB RAM** and **in-memory only** — disk persistence (`AOF`/`RDB`) is disabled on the Free plan (persistence requires paid **256 MB+** plans).
   - **Failure mode:** Any Render free-tier restart/deploy wipes all queued BullMQ delayed wave jobs, and 25 MB hits `OOM` rapidly under `noeviction`.
2. **Upstash Redis (Free Tier):**
   - Provides **250 MB** storage and `noeviction`, but is strictly capped at **500,000 commands/month**.
   - **Failure mode:** An idle BullMQ worker continuously issues `BRPOPLPUSH`/`BZPOPMIN`/stall-check Lua scripts and heartbeats, rapidly exhausting the 500k/month command cap. Upstash's own official documentation explicitly advises **against** using Pay-As-You-Go/Free tiers for BullMQ workers for this reason.
3. **Locked Production Decision — MongoDB-Backed In-Process Reconciliation Fallback:**
   - RaktSetu retains **zero Redis/BullMQ dependencies** and uses MongoDB as the durable scheduling source of truth via persisted `nextWaveAt`, `lastWaveDispatchedAt`, `scheduledWaveKey` (`wave:<requestId>:<wave>`), and `scheduledExpiryKey` (`expiry:<requestId>`) fields indexed by `{ state: 1, nextWaveAt: 1 }`.
   - **Atomic Wave Claims:** `triggerWave` claims each wave atomically (`findOneAndUpdate` guarding `currentWave: { $lt: waveNumber }` + `expiresAt: { $gt: now }` + `$inc: { version: 1 }`) so concurrent timers, boot reconciliation, and cron sweeps never double-dispatch a wave.
   - **Boot Reconciliation & `node-cron` Backup Sweep:** On startup (after Render cold starts or container restarts), `reconcileActiveRequests()` immediately expires overdue requests (`expiresAt <= now`) and schedules only the *next* pending wave (`currentWave + 1` at `max(0, nextWaveAt - now)`), while `startSchedulerCron()` sweeps missed waves/expiries in the background.
   - **Single-Process vs. Split-Worker Toggle (`RUN_WORKER_IN_API`):** Set `RUN_WORKER_IN_API=true` on single-instance free hosting (Render Free Web Service), or `RUN_WORKER_IN_API=false` alongside a dedicated worker container running `node dist/scheduler.js` in self-hosted Docker Compose deployments.
