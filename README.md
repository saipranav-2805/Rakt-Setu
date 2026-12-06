# RaktSetu (रक्तसेतु) — Emergency Blood Donor Matching Platform

[![RaktSetu CI](https://github.com/saipranav-2805/RaktSetu/actions/workflows/ci.yml/badge.svg)](https://github.com/saipranav-2805/RaktSetu/actions/workflows/ci.yml)

**RaktSetu** is a web-first emergency blood donor coordination platform that dispatches verified voluntary donors in escalating geospatial waves (`5 km -> 15 km -> 30 km -> 50 km`) while streaming live acceptances to the requester's dashboard over Server-Sent Events (SSE). It combines a MongoDB `$geoNear` + 5-factor donor ranking engine, an In-Process MongoDB Reconciliation Scheduler requiring zero Redis/BullMQ, atomic `findOneAndUpdate` slot allocation that prevents over-allocation under simultaneous donor replies, HMAC-SHA256 OTP authentication with `RateLimitBucket` TTL rate limiting, per-donor notification routing with seeded-donor production guards, and an isolated 24-hour TTL Guided Demo Tour. Donor alerts and OTP delivery are **simulated** in the current version (see [Current Scope & Limitations](#current-scope--limitations)).

---

## Live Demo & Walkthrough

- **Live Web App (Vercel):** `https://<your-raktsetu-app>.vercel.app` *(configure after deploying `client/` to Vercel; see [DEPLOYMENT.md](docs/DEPLOYMENT.md))*
  > **Cold-Start Note:** The backend runs on a **Render Free Web Service**, which spins down after 15 minutes of inactivity. The first request after idle takes ~30–60 seconds while the server boots, connects to MongoDB Atlas M0, and runs `reconcileActiveRequests()`. The frontend displays [`ServerWakeOverlay`](client/src/components/ServerWakeOverlay.tsx) polling `/health` with progressive backoff and restores the session automatically once ready.
- **2-Minute Video Walkthrough:** `[Add Loom / YouTube walkthrough link here]` *(recommended flow: Home Hero -> Interactive Guided Demo Tour `/demo/:scenarioId` -> Wave 1–2 SSE live map & simulated WhatsApp drawer -> 50-way concurrency & Admin Integrity Queue)*
- **Guided walkthrough:** Lazy-loaded, skippable 9-step site-wide product tour (`WelcomeTourCard` on `/` for first-time visitors, plus `"Take a tour"` in the header and footer) that highlights key flows across `/`, `/request/new`, `/register-donor`, and `/disclaimer` and finishes with a `"Try Demo"` handoff to `/demo/:scenarioId`.

---

## Screenshots

> Capture slots below are ready for production screenshots (no binary image assets are currently checked into the repository):

| View | Route | Capture Slot | What It Shows |
| :--- | :--- | :--- | :--- |
| **Home Hero & Live Stats** | `/` | `<!-- ![Home Hero](docs/screenshots/home-hero.png) -->` *[Capture Slot: Home Hero]* | Emergency request CTA, donor onboarding CTA, Guided Demo launch card, and live donor/wave engine metrics |
| **Site-Wide Product Tour** | `/` (overlay) | `<!-- ![Site-Wide Product Tour](docs/screenshots/site-tour.png) -->` *[Capture Slot: Site-Wide Product Tour]* | Lazy-loaded, skippable 9-step spotlight walkthrough (`"Take a tour"` header/footer entry) with `"Try Demo"` handoff |
| **Live Request Dashboard** | `/r/:code` | `<!-- ![Live Request Dashboard](docs/screenshots/live-dashboard.png) -->` *[Capture Slot: Live Request Dashboard]* | Real-time SSE wave status, confirmed vs. needed units, and contact reveal unlocked only after verified acceptance |
| **Interactive Guided Demo Tour** | `/demo/:scenarioId` | `<!-- ![Guided Demo Tour](docs/screenshots/guided-demo.png) -->` *[Capture Slot: Interactive Guided Demo Tour]* | 8-step Leaflet map walkthrough, 5-factor candidate scoring breakdown, simulated WhatsApp messages, and live `AuditEvent` chain verification |
| **Admin Integrity Queue** | `/admin` | `<!-- ![Admin Integrity Queue](docs/screenshots/admin-queue.png) -->` *[Capture Slot: Admin Integrity Queue]* | Risk-scored (`0–100`) flagged requests, moderation actions, and masked phone enforcement (`ADMIN_PHONES` RBAC) |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["Client (Vercel · React 19 + Vite + Tailwind + Leaflet)"]
        WEB["Web App + Live SSE Dashboard"]
        WAKE["ServerWakeOverlay (/health backoff)"]
        DEMO["Guided Demo Tour (/demo/:scenarioId)"]
    end

    subgraph Server["API + In-Process Wave Scheduler (Render / Node 20 · Express 4.21.2 + TypeScript)"]
        API["REST API + SSE Stream (/api/v1)"]
        SCHED["In-Process Scheduler\n(scheduler.ts · waveService.ts · node-cron)"]
        BOOT["Boot Reconciliation\nreconcileActiveRequests()"]
        ACCEPT["Atomic Slot Claim\n(acceptService.ts)"]
        ROUTER["Per-Donor Router +\nSeededDonorSendError Guard"]
    end

    subgraph Data["MongoDB Atlas M0 / MongoDB 7.0"]
        DONORS[("Donors (location_2dsphere)\nRequests (nextWaveAt, currentWave)")]
        AUTH_DB[("OtpChallenge (TTL)\nRateLimitBucket (TTL)\nRefreshToken (TTL)")]
        AUDIT_DB[("AuditEvent (SHA-256 Hash-Chain)\nTTL-Isolated isDemo Records (24h)")]
    end

    subgraph Providers["Simulated Delivery"]
        OTP["OtpSender\n(console | demo)"]
        MOCK["MockProvider\n(donor alerts)"]
    end

    WEB -->|HTTPS + HttpOnly Refresh Cookie| API
    WAKE -->|GET /health| API
    DEMO -->|Isolated Demo JWT| API
    API -->|text/event-stream| WEB
    API --> SCHED
    BOOT --> SCHED
    SCHED --> DONORS
    SCHED --> ROUTER
    API --> AUTH_DB
    API --> AUDIT_DB
    API --> ACCEPT
    ACCEPT --> DONORS
    ACCEPT --> AUDIT_DB
    API --> OTP
    ROUTER --> MOCK
```

---

## Key Engineering Decisions

### 1. In-Process MongoDB Reconciliation Scheduler vs. BullMQ/Redis & Raw `setTimeout`
- **Why not BullMQ + Free Redis:** Evaluated against official free-tier Redis limits (documented in [DEPLOYMENT.md](docs/DEPLOYMENT.md)):
  - **Render Key Value (Free):** **25 MB RAM** and **in-memory only** (disk persistence requires paid 256 MB+ plans), so any restart/redeploy wipes queued wave jobs and `noeviction` rapidly hits `OOM`.
  - **Upstash Redis (Free):** **250 MB** with a **500,000 commands/month** cap; idle BullMQ workers execute continuous blocking reads and stall-check Lua scripts that exhaust the monthly command budget.
- **Why not raw `setTimeout` alone:** Plain in-memory timers vanish whenever Render spins down an idle Free Web Service or a container restarts.
- **RaktSetu's Solution ([`waveService.ts`](server/src/services/waveService.ts), [`scheduler.ts`](server/src/scheduler.ts)):** Persists scheduling truth directly on `Request` documents (`nextWaveAt`, `lastWaveDispatchedAt`, `scheduledWaveKey`, `scheduledExpiryKey`), claims waves atomically via `RequestModel.findOneAndUpdate({ _id, currentWave: { $lt: waveNumber }, state: { $in: ACTIVE_REQUEST_STATES }, expiresAt: { $gt: now } }, ...)`, and pairs in-memory timers with a `node-cron` backup sweep (`*/30 * * * * *` in-API when `RUN_WORKER_IN_API=true`, or `*/2 * * * * *` in standalone `dist/scheduler.js` when `RUN_WORKER_IN_API=false`).

### 2. Atomic `findOneAndUpdate` Slot Claim vs. Multi-Document Transactions
- **Why not multi-doc transactions on every accept:** Multi-document transactions require replica sets, add lock/retry complexity under contention, and are unnecessary when single-document atomic conditional updates enforce the invariant cleanly on **both** standalone MongoDB and free **MongoDB Atlas M0**.
- **RaktSetu's Solution ([`acceptService.ts`](server/src/services/acceptance/acceptService.ts)):**
  1. Atomically claims the `(requestId, donorId)` pair in `Acceptance` via `findOneAndUpdate(..., { $setOnInsert: { status: 'WAITLISTED', ... } }, { upsert: true, includeResultMetadata: true })` (plus `11000` duplicate-key guard) so the same donor cannot double-increment `unitsConfirmed` by clicking Web `/accept` and replying `YES` on WhatsApp concurrently.
  2. Executes a single atomic slot claim on `Request`:
     ```ts
     const updatedRequest = await RequestModel.findOneAndUpdate(
       {
         _id: id,
         unitsConfirmed: { $lt: targetReq.unitsNeeded },
         state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
       },
       { $inc: { unitsConfirmed: 1 } },
       { new: true }
     );
     ```
  3. Promotes the donor to `ACCEPTED` (unlocking masked-until-accept contact details and broadcasting via SSE) when `updatedRequest` is non-null, or cleanly leaves the donor `WAITLISTED` with **0 over-allocation**.

### 3. Per-Donor Provider Routing + `SeededDonorSendError` Production Guard
- **Per-donor routing ([`notifications/index.ts`](server/src/services/notifications/index.ts)):** `resolveProviderForDonor(donor)` enforces:
  - `donor.isSeeded === true` **always** routes to `MockProvider`, regardless of the configured provider.
  - Real donors (`isSeeded: false`) must satisfy `whatsappVerified && consent.whatsapp && whatsappOptInAt` before being routed to the configured provider (currently `MockProvider` only; a real WhatsApp/SMS provider is a future extension behind the same `INotificationProvider` interface).
- **Hard production guard:** `assertSafeProviderForDonor()` throws `SeededDonorSendError` (`code: 'SEEDED_REAL_SEND_FORBIDDEN'`) if any code path attempts to dispatch a non-`mock` provider to a seeded donor in `NODE_ENV=production` unless `ALLOW_REAL_SEND_TO_SEEDED=true` is explicitly set.

### 4. HMAC-SHA256 OTP + `RateLimitBucket` TTL Rate Limits + Production Console Refusal
- **Cryptographic OTP lifecycle ([`otpService.ts`](server/src/services/otp/otpService.ts), [`OtpChallenge.ts`](server/src/models/OtpChallenge.ts)):**
  - Generates 6-digit codes with `crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')` (no `Math.random` or hardcoded fallback codes).
  - Stores HMAC-SHA256(`OTP_HMAC_SECRET`, `${phoneE164}:${purpose}:${code}`) in TTL-indexed `OtpChallenge` documents (`OTP_TTL_SECONDS=300`) and verifies with `crypto.timingSafeEqual`, atomically deleting the challenge on first valid verify (`findOneAndDelete`).
  - Enforces **30s resend cooldown**, **5 failed attempts -> 15-minute lockout** (HTTP `429`, without resetting `attempts` or `lockedUntil` on resend), and **5 sends/phone/hour** + **20 sends/IP/hour** via MongoDB TTL [`RateLimitBucket`](server/src/models/RateLimitBucket.ts) (`MongoRateLimitStore`).
  - Logs `AuditEvent` entries using `maskPhone` (`+91•••••1234`) and HMAC `phoneHash`—never plaintext OTPs or full phone numbers.
- **Boot fail-fast ([`env.ts`](server/src/config/env.ts), [`console.provider.ts`](server/src/services/notifications/console.provider.ts)):** `ConsoleOtpProvider` throws immediately on instantiation or `send()` when `NODE_ENV=production`, and `validateEnv()` refuses server boot in production if `OTP_PROVIDER=console`, `CORS_ORIGIN`/`CLIENT_ORIGIN` is missing, or any cryptographic secret (`OTP_HMAC_SECRET`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`) is under 32 characters.

### 5. Boot Restart Reconciliation (`reconcileActiveRequests()`)
- On API startup (`RUN_WORKER_IN_API=true`) and worker startup (`scheduler.ts`), `reconcileActiveRequests()` in [`waveService.ts`](server/src/services/waveService.ts):
  1. Atomically expires any active request whose `expiresAt <= now` (`EXPIRED`) and emits `REQUEST_EXPIRED` audit + SSE events.
  2. Resumes non-expired active requests by scheduling expiry timers and only the **next** pending wave (`currentWave + 1` after `max(0, nextWaveAt - now)`), never re-dispatching waves already recorded in `currentWave`.

---

## Verified Test Results & Benchmarks

All benchmark and contention numbers below are directly measured against Docker `mongo:7.0` (`7.0.48`, `raktsetu-mongo`) and documented in [`docs/benchmarks.md`](docs/benchmarks.md).

### 50-Way Concurrency Showpiece ([`acceptContention.test.ts`](server/tests/concurrency/acceptContention.test.ts))
Fires **50 simultaneous `Promise.all` acceptance requests** for **2 required units**:
```text
[Concurrency Showpiece] 50 simultaneous accepts for 2 units -> confirmed=2, waitlisted=48, overAllocation=0, durationMs=37.02
```

### 100,000-Donor `$geoNear` Geospatial Matching Benchmark ([`benchmarkMatching.ts`](server/src/scripts/benchmarkMatching.ts))
Seeds **100,000 donors** + **100,000 users** across 4 Indian metro hubs (Hyderabad, Bengaluru, Delhi, Mumbai) in **`15,851.67 ms` (`15.85 s`)**, then executes 10 warm-up queries + **100 timed iterations** of the production `$geoNear` + NBTC eligibility + `$lookup` (`users`) pipeline:

| Wave Radius | Iterations | Avg Candidates Returned | p50 (ms) | p95 (ms) | Max (ms) | MongoDB `explain('executionStats')` |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **5 km** (Wave 1) | 25 | 1,380.2 | 51.50 | **57.11** | 62.01 | — |
| **15 km** (Wave 2) | 25 | 4,900.2 | 177.54 | **191.17** | 202.67 | `GEO_NEAR_2DSPHERE` (`location_2dsphere`), **`111 ms`**, `17,322` keys / `31,007` docs examined |
| **30 km** (Wave 3) | 25 | 8,335.0 | 289.39 | **314.79** | 319.81 | — |
| **50 km** (Wave 4) | 25 | 8,335.0 | 291.02 | **313.66** | 318.70 | `GEO_NEAR_2DSPHERE` (`location_2dsphere`), **`185 ms`**, `26,567` keys / `50,000` docs examined |
| **Overall** | **100** | **5,737.6** | **202.67** | **312.02** | **319.81** | — |

### Test Suite & GitHub Actions CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml))
CI runs four jobs on every push/PR to `main`:
1. **`server-lint-and-test`:** TypeScript typecheck (`npm run lint`), build (`npm run build`), and unit + integration suite (`npm test -- --exclude tests/concurrency/**`) against `mongo:7.0` (covering OTP security, auth/cross-site refresh rotation, request lifecycle, restart reconciliation, per-donor routing, seeding, demo tour isolation, stats aggregation, and security hardening).
2. **`concurrency-showpiece`:** Dedicated `mongo:7.0` job running `npm run test:concurrency`.
3. **`client-lint-and-build`:** `npm run lint`, `npm run build`, and `npm audit --audit-level=high`.
4. **`secrets-scan`:** Verifies zero tracked `.env` files and scans source files for hardcoded keys/secrets.

Run locally inside `server/`:
```bash
npm test                  # Full Vitest unit, integration, and concurrency suite
npm run test:concurrency  # Isolated 50-way contention test
npm run benchmark         # 100k $geoNear + $lookup benchmark (uses separate raktsetu_benchmark DB)
```

---

## How to Run & Deploy

### 1. Local Setup (Docker Compose)
```bash
cp .env.example .env
cp server/.env.example server/.env
cp client/.env.example client/.env

docker compose up -d
```
Boots four containers defined in [`docker-compose.yml`](docker-compose.yml):
- `raktsetu-mongo`: MongoDB 7.0 on port `27017`
- `raktsetu-api`: Express REST API + SSE on port `5001` (`RUN_WORKER_IN_API=false`)
- `raktsetu-worker`: Dedicated In-Process Wave Scheduler (`node dist/scheduler.js`)
- `raktsetu-client`: React 19 + Nginx SPA on port `3000`

*(Optional)* Run without Docker using local MongoDB + Node 20+:
```bash
# Terminal 1 (API + in-process scheduler with RUN_WORKER_IN_API=true)
cd server && npm install && npm run dev

# Terminal 2 (Frontend)
cd client && npm install && npm run dev

# Optional: seed 5,000 synthetic donors (isSeeded: true, +910000... phones)
cd server && npm run seed 5000
```

### 2. Cloud Deployment ($0/mo Free Tier: Atlas M0 + Render + Vercel) & Self-Hosted VPS
- **Cloud ($0/mo):** MongoDB Atlas M0 (512 MB) -> Render Free Web Service (`server/`, `RUN_WORKER_IN_API=true`, `COOKIE_SAME_SITE=none`) -> Vercel SPA (`client/`, `client/vercel.json` rewrites).
- **Self-Hosted VPS:** [`docker-compose.prod.yml`](docker-compose.prod.yml) + [`Caddyfile`](Caddyfile) (single-node MongoDB replica set, split API + `scheduler.js` worker, and automatic Let's Encrypt TLS with `flush_interval -1` for SSE).
- Full step-by-step instructions and post-deploy smoke checklist are in **[DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

### 3. Complete Environment Variables Reference
Matches [`.env.example`](.env.example), [`server/.env.example`](server/.env.example), [`client/.env.example`](client/.env.example), and [`server/src/config/env.ts`](server/src/config/env.ts):

| Variable | Scope | Required | Default / Example | Description |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Server | **Yes** | `development` / `production` | Enables strict production config validation, `Secure` cookies, and `SeededDonorSendError` guard |
| `PORT` | Server | No | `5000` | HTTP listen port |
| `RUN_WORKER_IN_API` | Server | No | `true` | `true` runs wave scheduler & `node-cron` inside API (Render); `false` delegates to `node dist/scheduler.js` |
| `CORS_ORIGIN` | Server | **Yes (Prod)** | `http://localhost:5173,http://localhost:3000` | Comma-separated allowed CORS origins (`CLIENT_ORIGIN` supported as fallback alias) |
| `CORS_ORIGIN_PREVIEW_REGEX` | Server | No | `""` (e.g. `^https://raktsetu-.*\.vercel\.app$`) | Optional JS regex (without enclosing slashes) allowing Vercel preview origins |
| `CLIENT_ORIGIN` | Server | Alias | `http://localhost:5173` | Legacy fallback alias for `CORS_ORIGIN` (`CORS_ORIGIN` takes precedence) |
| `APP_BASE_URL` | Server | **Yes (Prod)** | `http://localhost:5173` | Public frontend base URL used in notification deep links (falls back to `CORS_ORIGIN`/`CLIENT_ORIGIN`/`CLIENT_URL`) |
| `MONGODB_URI` | Server | **Yes** | `mongodb://localhost:27017/raktsetu` | MongoDB Atlas M0 or local MongoDB URI (`MONGO_URI` supported as fallback) |
| `OTP_HMAC_SECRET` | Server | **Yes (Prod, ≥32 chars)** | Ephemeral CSPRNG in dev/test | HMAC-SHA256 secret for `OtpChallenge` codes & audit `phoneHash` (`openssl rand -hex 32`) |
| `JWT_ACCESS_SECRET` | Server | **Yes (Prod, ≥32 chars)** | Ephemeral CSPRNG in dev/test | Signing secret for access JWTs |
| `JWT_REFRESH_SECRET` | Server | **Yes (Prod, ≥32 chars)** | Ephemeral CSPRNG in dev/test | Signing secret for rotating refresh JWTs |
| `JWT_ACCESS_EXPIRES_IN` | Server | No | `15m` | Access JWT lifetime |
| `JWT_REFRESH_EXPIRES_IN` | Server | No | `7d` | Refresh JWT & `HttpOnly` cookie lifetime |
| `COOKIE_SAME_SITE` | Server | No | `none` (prod) / `lax` (dev) | Refresh cookie `SameSite` policy (`none` \| `lax` \| `strict`) |
| `ADMIN_PHONES` | Server | No | `""` | Comma-separated E.164 phone allowlist permitted to receive/retain the `admin` role |
| `OTP_PROVIDER` | Server | No | `console` (dev) / `demo` (prod) | `console` \| `demo`. `console` prints the OTP to server logs and fails boot in production; `demo` returns the OTP on screen (requires `DEMO_ENABLED=true`). No real WhatsApp/SMS sender exists yet. |
| `OTP_TTL_SECONDS` | Server | No | `300` | OTP challenge validity window in seconds (positive integer) |
| `NOTIFY_PROVIDER` | Server | No | `mock` | Donor alert provider. Only `mock` is implemented; legacy provider names fall back to `mock`. |
| `NOTIFICATION_PROVIDER` | Server | Alias | `mock` | Legacy fallback alias when `NOTIFY_PROVIDER` is unset |
| `ALLOW_REAL_SEND_TO_SEEDED` | Server | No | `false` | Production safety guard; keeps `isSeeded: true` donors isolated to `MockProvider` unless `true` |
| `DEMO_ENABLED` | Server | No | `false` | Enables isolated `/api/v1/demo/*` Guided Demo Tour sessions (`DEMO_MODE` alias also supported) |
| `DEMO_MODE` | Server | Alias | `false` | Legacy alias for `DEMO_ENABLED` |
| `DEMO_WAVE_SECONDS` | Server | No | `6` | Seconds between waves in demo scenarios (`FAST_FORWARD_WAVE_SECONDS` fallback) |
| `FAST_FORWARD_WAVE_SECONDS` | Server | Alias | `6` | Legacy fallback alias for `DEMO_WAVE_SECONDS` |
| `DEMO_MAX_CONCURRENT_SCENARIOS` | Server | No | `10` | Maximum concurrent active demo scenarios allowed across the deployment |
| `VITE_API_URL` | Client | **Yes (Prod)** | `http://localhost:5000` | Deployed backend origin (no trailing slash) for Axios & SSE `EventSource` |
| `DOMAIN` | Infra | Self-hosted | `localhost` | Hostname used by [`Caddyfile`](Caddyfile) and [`docker-compose.prod.yml`](docker-compose.prod.yml) |

---

## Current Scope & Limitations

- **Simulated message delivery:** Donor alerts are dispatched through `MockProvider`, and OTPs are delivered by the `console` (development) or `demo` (on-screen) senders. There is **no real WhatsApp, SMS or webhook integration** in this version, so replies are accepted through the web app only. A real provider can be added behind the existing `INotificationProvider` / `OtpSender` interfaces.
- **Seeded donors** (`isSeeded: true`, synthetic `+910000...` numbers) never receive real outbound messages and always route to `MockProvider`.
- **Render Free Tier Cold Starts:** Free Web Services sleep after 15 minutes of inactivity, resulting in **~30–60 second** cold starts on the first request after idle (handled in the UI via `ServerWakeOverlay` and on the backend via `reconcileActiveRequests()`).
- **Pre-Launch Production Compliance Checklist (Required Before Live Clinical Use):**
  1. **NBTC Clinical Screening Verification:** RaktSetu only enforces self-declared NBTC donor intervals (90 days male / 120 days female, ages 18–65, ≥45 kg) and is **not** a medical service; certified blood bank staff / physicians must verify final clinical eligibility.
  2. **DPDP Act 2023 Legal Sign-Off:** Legal review of consent copy, data retention schedules, DPO / grievance contact details, and deletion workflows (`DELETE /api/v1/donors/me`).
  3. **Real message delivery:** A verified WhatsApp/SMS sender and approved message templates would be required before contacting real donors.

---

## Credits & What Is Original

- **Inspiration:** Inspired by the **Rakt Khoj** pitch concept. This repository is an independent engineering implementation.
- **Original Engineering Built Here:**
  - **In-Process MongoDB Reconciliation Scheduler** (`waveService.ts`, `scheduler.ts`) with atomic `findOneAndUpdate` wave claims, `node-cron` backup sweeps, and boot restart recovery (`reconcileActiveRequests()`).
  - **Concurrency-Safe Acceptance Engine** (`acceptService.ts`) preventing double-accepts and over-allocation across concurrent accept requests, verified by a 50-way contention test.
  - **100k `$geoNear` + 5-Factor Ranking Benchmark** (`candidateQuery.ts`, `ranking.ts`, `benchmarkMatching.ts`) with `explain('executionStats')` verification.
  - **Cryptographic OTP & Auth Pipeline** (`otpService.ts`, `OtpChallenge`, `RateLimitBucket` TTL rate limiting, `RefreshToken` rotation, `OtpSender` adapter layer, and `OtpVerification.tsx` 6-box sandbox UX).
  - **Per-Donor Routing & Production Guards** (`resolveProviderForDonor`, `SeededDonorSendError`), and SHA-256 hash-chained `AuditEvent` logging (`hashChain.ts`).
  - **Isolated Guided Demo Tour & Cold-Start UX** (`/demo/:scenarioId`, TTL-isolated `isDemo` data + deterministic PRNG wave simulation, `ServerWakeOverlay.tsx`, `ErrorBoundary.tsx`, and honest real-time `/api/v1/stats` telemetry).
