# RaktSetu (रक्तसेतु) 🩸
### Emergency Blood Donor Matching Platform

[![RaktSetu CI](https://github.com/saipranav-2805/RaktSetu/actions/workflows/ci.yml/badge.svg)](https://github.com/saipranav-2805/RaktSetu/actions/workflows/ci.yml)

> **Web-first, WhatsApp-assisted platform that lets a requester raise an emergency blood request in under 60 seconds and automatically finds, ranks, and notifies eligible donors in escalating waves, while showing live acceptances on the requester's screen.**

Built with a custom `$geoNear` geospatial ranking engine, an In-Process MongoDB Reconciliation Scheduler (zero Redis/BullMQ required), per-donor notification routing with seeded-donor safety guards, HMAC-verified OTP & webhook authentication, an isolated Guided Demo Tour, and atomic concurrency-safe unit allocation.

---

## 🏛 System Architecture

```mermaid
flowchart TD
    subgraph Client ["Frontend (React 19 + Vite + Tailwind CSS)"]
        UI["Mobile-First Web App + Leaflet Map"]
        TOUR["8-Step Guided Demo Tour (/demo/:scenarioId)"]
        SSE_HOOK["useEventSource (SSE Stream)"]
    end

    subgraph Server ["Backend (Node.js + Express + TypeScript)"]
        API["Express REST API (/api/v1)"]
        AUTH["Auth Service (OtpSender + JWT + httpOnly Refresh Cookie)"]
        STATE["State Machine (transition() with Optimistic Locking)"]
        RANK["5-Factor Geospatial Ranking Engine"]
        SCHED["In-Process MongoDB Reconciliation Scheduler<br/>(waveService + scheduler.ts + node-cron)"]
        ROUTER["Per-Donor Notification Router & Safety Guard"]
        WEBHOOK["Signature-Verified Idempotent Webhook Receiver"]
    end

    subgraph Data ["Datastore"]
        MONGO[("MongoDB 7.0<br/>2dsphere Index + Multi-Doc Transactions + TTL Collections")]
    end

    subgraph Messaging ["Outbound & OTP Channels"]
        OTP{"OtpSender"}
        PROVIDER{"INotificationProvider"}
        WA_CLOUD["WhatsApp Cloud API (Meta)"]
        TWILIO["Twilio WhatsApp Sandbox"]
        SMS["SMS Fallback"]
        MOCK["MockProvider (Seeded Donors / Demo / Tests)"]
    end

    UI -->|HTTPS REST| API
    TOUR -->|Isolated Demo JWT| API
    SSE_HOOK <---|text/event-stream (SSE + Heartbeats)| API
    API --> AUTH
    API --> STATE
    API --> MONGO
    AUTH --> OTP
    OTP --> TWILIO
    OTP --> WA_CLOUD
    SCHED -->|reconcileActiveRequests + Atomic Wave Claim| MONGO
    SCHED --> RANK
    SCHED --> ROUTER
    ROUTER -->|isSeeded / Demo| MOCK
    ROUTER -->|whatsappVerified + Opt-In| PROVIDER
    PROVIDER --> TWILIO
    PROVIDER --> WA_CLOUD
    PROVIDER --> SMS
    TWILIO -->|X-Twilio-Signature| WEBHOOK
    WA_CLOUD -->|X-Hub-Signature-256| WEBHOOK
    WEBHOOK --> MONGO
```

---

## ⚡ The Engineering Highlights

### 1. Concurrency-Safe Acceptance (The Showpiece)
* **The Problem:** 50 donors tap "Accept" on WhatsApp simultaneously, but only 2 units of blood are needed.
* **The Solution:** Atomic conditional update using MongoDB (`server/src/services/acceptance/acceptService.ts` & `server/tests/concurrency/acceptContention.test.ts`):
  ```javascript
  const updated = await RequestModel.findOneAndUpdate(
    {
      _id: requestId,
      unitsConfirmed: { $lt: unitsNeeded },
      state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] }
    },
    { $inc: { unitsConfirmed: 1 } },
    { new: true }
  );
  ```
* If the update succeeds, the donor is marked **`ACCEPTED`**, contact details are unlocked, and the requester dashboard updates via SSE.
* If the update returns `null` (quota filled during race condition), the donor is seamlessly marked **`WAITLISTED`** on standby.
* **Measured Test Proof** ([benchmarks.md](project-records/benchmarks.md)):
  ```text
  [Concurrency Showpiece] 50 simultaneous accepts for 2 units -> confirmed=2, waitlisted=48, overAllocation=0, durationMs=37.02
  ```

### 2. Multi-Factor Geospatial Ranking Engine & 100k Benchmark
Rather than naive radial broadcasting, donors are selected via `$geoNear` (`location_2dsphere` index) + NBTC eligibility filtering + `users` `$lookup` and scored:
$$\text{score} = 0.40 \cdot \text{proximity} + 0.25 \cdot \text{response} + 0.15 \cdot \text{exactMatch} + 0.10 \cdot \text{recency} + 0.10 \cdot \text{fatigue}$$

- **`proximityScore` ($0.40$):** Normalized inverse distance within the current wave radius ($1 - d/R$).
- **`responseScore` ($0.25$):** Historical ratio of accepted to notified requests ($\text{accepted} / \text{notified}$).
- **`exactMatchBonus` ($0.15$):** $1.0$ for identical blood group; $0.0$ for compatible-only.
- **`recencyOfActivity` ($0.10$):** High for donors active within the last 30 days.
- **`fatigueInverse` ($0.10$):** Protects active donors; excludes anyone notified within the last 24 hours.

**100,000-Donor Measured Latency** (MongoDB 7.0 `raktsetu-mongo`, 10 warm-up + 100 timed iterations across 4 Indian metro hubs — full report in [benchmarks.md](project-records/benchmarks.md)):
- **5 km Wave 1:** p50 **51.50 ms**, p95 **57.11 ms**
- **15 km Wave 2:** p50 **177.54 ms**, p95 **191.17 ms** (`explain('executionStats')`: `GEO_NEAR_2DSPHERE` on `location_2dsphere`, `111 ms`)
- **30 km Wave 3:** p50 **289.39 ms**, p95 **314.79 ms**
- **50 km Wave 4:** p50 **291.02 ms**, p95 **313.66 ms** (`explain('executionStats')`: `GEO_NEAR_2DSPHERE` on `location_2dsphere`, `185 ms`)
- **Overall (100 queries):** p50 **202.67 ms**, p95 **312.02 ms**

### 3. In-Process MongoDB Reconciliation Scheduler
Wave escalation runs without Redis or BullMQ using deterministic wave keys (`wave:<requestId>:<waveNumber>`) and expiry keys (`expiry:<requestId>`) persisted on `Request` (`nextWaveAt`, `lastWaveDispatchedAt`, `scheduledWaveKey`, `scheduledExpiryKey`):
| Wave | Radius | Donors Notified | Wait Time (Critical) | Wait Time (Urgent) |
| :--- | :--- | :--- | :--- | :--- |
| **Wave 1** | 5 km | Top 10 | 10 min | 20 min |
| **Wave 2** | 15 km | Next 20 | 10 min | 20 min |
| **Wave 3** | 30 km | Next 30 | 15 min | 30 min |
| **Wave 4** | 50 km | Next 40 | Until Expiry | Until Expiry |

- **Restart Reconciliation (`reconcileActiveRequests`):** On boot and via a backup `node-cron` sweep, overdue requests are marked `EXPIRED`, overdue waves catch up via an atomic `findOneAndUpdate` claim on `currentWave`, and active timers resume cleanly without duplicating already-dispatched waves.
- **Deployment Modes:** Supports single-process execution (`RUN_WORKER_IN_API=true` for local/free-tier hosting) or split API + dedicated worker (`RUN_WORKER_IN_API=false` + `node dist/scheduler.js` in Docker Compose).

### 4. `OtpSender`, Per-Donor Notification Routing & Seeded Safety Guard
- **`OtpSender` Abstraction:** Supports `TwilioOtpProvider` (WhatsApp Sandbox / Content Templates), `MetaCloudOtpProvider`, `ConsoleOtpProvider` (development/test only — rejected on boot if `NODE_ENV=production`), and `DemoOtpProvider`. OTPs are stored as HMAC-SHA256 hashes in TTL-indexed `OtpChallenge` documents with MongoDB-backed rate limiting (`RateLimitBucket`).
- **Per-Donor Routing (`resolveProviderForDonor`):** Synthetic donors (`isSeeded: true`) always route to `MockProvider`, and attempting real outbound sends to a seeded donor in production raises `SeededDonorSendError` unless `ALLOW_REAL_SEND_TO_SEEDED=true` is explicitly set. Real donors require `whatsappVerified && consent.whatsapp && whatsappOptInAt` before routing to `TwilioProvider` or `WhatsAppCloudProvider`.

### 5. Isolated Guided Demo Tour (`/demo/:scenarioId`)
- One-click **"Try Demo (no login)"** provisions an ephemeral `isDemo: true` session with a scoped JWT (`demo: true, scenarioId`) and 24-hour MongoDB TTL auto-expiry across `User`, `Request`, `Acceptance`, `Notification`, and `AuditEvent`.
- Runs an 8-step interactive Leaflet map + SSE walkthrough against an isolated synthetic cohort (`MockProvider` only — zero real notifications) and an isolated `demo:<scenarioId>` SHA-256 audit chain that can be verified live from the UI without affecting production queues or audit chains.

### 6. Privacy by Design (DPDP Act 2023 Aware) & Tamper-Evident Audit Log
- Donor phone numbers are **never shown** before verified acceptance; requesters see only first name, blood group, and distance band.
- Inbound Twilio (`X-Twilio-Signature`) and Meta (`X-Hub-Signature-256`) webhooks fail closed (`401`) and enforce idempotency via `WebhookEvent`.
- Every request state transition and contact unlock appends a SHA-256 hash-chained audit record:
  $$\text{hash} = \text{SHA-256}(\text{prevHash} + \text{canonicalJSON}(\text{event}))$$

---

## 📜 National Blood Transfusion Council (NBTC) Guidelines Citation

RaktSetu implements voluntary donation safety intervals following NBTC (Ministry of Health & Family Welfare, Government of India) guidelines:
- **Male Donors:** 90 days (~3 months) minimum interval between whole blood donations.
- **Female Donors:** 120 days (~4 months) minimum interval between whole blood donations.
- **Age limits:** 18 to 65 years.
- **Weight threshold:** Minimum 45 kg.
- **Statutory Law:** Selling blood or receiving financial remuneration is illegal in India under the Drugs and Cosmetics Act. RaktSetu is strictly non-monetary.

---

## 🛠 Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, Vite, Tailwind CSS, TanStack Query, Leaflet (OpenStreetMap) |
| **Backend API** | Node.js, Express, TypeScript, Zod |
| **Scheduler & Rate Limiting** | In-Process MongoDB Reconciliation Scheduler (`node-cron` + `RateLimitBucket` TTL) |
| **Database** | MongoDB 7.0 (Mongoose, `2dsphere` geospatial index, Replica Set transactions) |
| **Real-time** | Server-Sent Events (SSE with proxy heartbeats) |
| **Messaging & OTP** | `OtpSender` + `INotificationProvider` (Twilio WhatsApp, Meta Cloud API, SMS, Mock) |
| **Testing & Benchmarks** | Vitest, Supertest, 50-Way Concurrency Suite, 100k `$geoNear` Benchmark |
| **DevOps** | Docker, Docker Compose, Caddy (Prod TLS), GitHub Actions CI |

---

## 🚀 Getting Started

### 1. Prerequisites
- Docker & Docker Compose **or** local MongoDB 7.0 + Node.js (v20+ LTS).

### 2. Environment Setup
```bash
cp .env.example .env
cp server/.env.example server/.env
cp client/.env.example client/.env
```

### 3. Launching with Docker Compose
```bash
docker compose up -d
```
This boots:
- `raktsetu-mongo`: MongoDB 7.0 on port `27017`
- `raktsetu-api`: Express REST API + SSE on port `5001` (`RUN_WORKER_IN_API=false`)
- `raktsetu-worker`: Dedicated In-Process Wave Scheduler (`node dist/scheduler.js`)
- `raktsetu-client`: React 19 + Nginx frontend on port `3000`

### 4. Running Locally
```bash
# In server/ (single-process mode with RUN_WORKER_IN_API=true)
npm install
npm run dev

# Optional: run standalone scheduler worker in a second terminal (with RUN_WORKER_IN_API=false)
npm run worker

# In client/
npm install
npm run dev
```

### 5. Running Tests & Benchmarks
```bash
cd server

# Unit & integration suite
npm test

# 50-way Showpiece Concurrency Test
npm run test:concurrency

# 100,000-donor $geoNear + $lookup benchmark (uses separate raktsetu_benchmark DB)
npm run benchmark
```

### 6. Seeding Synthetic Donors (5k - 100k)
```bash
cd server
npm run seed 5000
```
