# 🚀 RaktSetu — Free-Tier Cloud & Self-Hosted Deployment Guide

> Complete, production-hardened guide to running RaktSetu locally, deploying to **100% free tiers ($0/month)** on **MongoDB Atlas M0 + Render + Vercel**, or self-hosting with **Docker Compose + Caddy**.

---

## 🏗️ Architecture & Queue Decision (Why Zero Redis / Zero BullMQ)

```
┌──────────────────────────────────────┐   HTTPS REST + SSE (withCredentials)   ┌──────────────────────────────────────┐
│  React 19 + Vite SPA (Vercel)        │ ◄────────────────────────────────────► │  Express API + Scheduler (Render)    │
│  - client/vercel.json SPA rewrites   │   Cross-site HttpOnly; SameSite=None   │  - RUN_WORKER_IN_API=true            │
│  - ServerWakeOverlay (~60s spin-up)  │   15s SSE heartbeats + Last-Event-ID   │  - node-cron + boot reconciliation   │
└──────────────────────────────────────┘                                        └──────────────────┬───────────────────┘
                                                                                                   │ Mongoose ODM
                                                                                                   ▼
                                                                                ┌──────────────────────────────────────┐
                                                                                │  MongoDB Atlas M0 (Free 512 MB)      │
                                                                                │  - 2dsphere geo index + TTL collections
                                                                                │  - Durable nextWaveAt / wave claims  │
                                                                                └──────────────────────────────────────┘
```

### Official Free-Tier Redis Research & MongoDB Reconciliation Decision

Before removing Redis/BullMQ, we evaluated official free-tier Redis offerings against BullMQ's requirements (`maxmemory-policy=noeviction`, blocking worker reads, and periodic stall-check Lua scripts):

| Managed Redis Option | Free-Tier Limits | Why It Fails for BullMQ |
|---|---|---|
| **Render Key Value (Free)** | **25 MB RAM**, **in-memory only** (disk persistence requires paid **256 MB+** plans) | Restarting or redeploying wipes all queued wave jobs; 25 MB hits `OOM` rapidly under `noeviction`. |
| **Upstash Redis (Free)** | **250 MB** + `noeviction`, **500,000 commands/month** cap | Idle BullMQ workers continuously run blocking commands & stall-check Lua scripts that drain the 500k monthly command cap. Upstash's official docs explicitly advise against Pay-As-You-Go/Free tiers for BullMQ. |

**Decision — MongoDB-Backed In-Process Reconciliation Fallback:**
- RaktSetu stores scheduling truth directly in MongoDB (`nextWaveAt`, `lastWaveDispatchedAt`, `scheduledWaveKey`, `scheduledExpiryKey`, indexed by `{ state: 1, nextWaveAt: 1 }`).
- **Atomic Wave Claims:** Every wave execution uses `RequestModel.findOneAndUpdate` guarding `currentWave: { $lt: waveNumber }` and `expiresAt: { $gt: now }` with `$inc: { version: 1 }` so concurrent timers, boot reconciliation, and cron sweeps never double-dispatch a wave.
- **Boot Reconciliation + `node-cron` Backup Sweep:** On server startup (including after a Render cold start), `reconcileActiveRequests()` immediately expires overdue requests (`expiresAt <= now`) and schedules only the *next* pending wave (`currentWave + 1` at `max(0, nextWaveAt - now)`), while `startSchedulerCron()` sweeps missed windows in the background.
- **`RUN_WORKER_IN_API` Split Toggle:** Keep `RUN_WORKER_IN_API=true` on single-instance free hosting (Render Free Web Service), or set `RUN_WORKER_IN_API=false` alongside a dedicated worker container running `node dist/scheduler.js` in Docker Compose.

---

## 💻 Local Development Setup

### Prerequisites
- **Node.js** v18+ (`node -v`)
- **MongoDB** running locally (`mongod` or `docker compose up mongo -d`)

### Terminal 1 — Backend API (`http://localhost:5000`)
```bash
cd server
npm install
cp .env.example .env
npm run dev
```
> Health check: `http://localhost:5000/health` (returns `{ ok: true, status: "ok", redis: "disabled", mongo: "connected", ... }`).

### Terminal 2 — Frontend Client (`http://localhost:5173`)
```bash
cd client
npm install
cp .env.example .env
npm run dev
```

*(Optional)* Seed 5,000 synthetic test donors (`isSeeded: true`):
```bash
cd server
npm run seed
```

---

## 🌐 Free-Tier Cloud Deployment (Atlas M0 + Render + Vercel)

```
Step 1: MongoDB Atlas M0  ──►  Step 2: Render Free API  ──►  Step 3: Vercel SPA  ──►  Step 4: OTP mode
```

---

### Step 1: MongoDB Atlas M0 (Free Forever, 512 MB)

1. Sign up / log in to [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Click **Create** → choose **M0 (Free)**, select **AWS**, and pick the region closest to your Render service (e.g. `ap-south-1` Mumbai or `us-east-1`).
3. Under **Database Access**, create a database user (e.g. `raktsetu_app`) with a strong generated password and **Read and write to any database** permissions.
4. Under **Network Access**, add `0.0.0.0/0` (*Allow Access from Anywhere*) so Render's dynamic outbound IPs can connect.
5. Click **Connect** → **Drivers (Node.js)**, copy the SRV URI, and insert your password and `/raktsetu` database name before `?`:
   ```text
   mongodb+srv://raktsetu_app:<PASSWORD>@cluster0.xxxxx.mongodb.net/raktsetu?retryWrites=true&w=majority
   ```

---

### Step 2: Render Free Web Service (Backend API + In-Process Scheduler)

1. Push your repository to GitHub (`git push origin main`).
2. In the [Render Dashboard](https://dashboard.render.com), click **New +** → **Web Service** and connect your `RaktSetu` repository.
3. Configure the service settings:
   - **Root Directory**: `server`
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build` (TypeScript and `@types/*` are regular dependencies on purpose: Render sets `NODE_ENV=production`, which makes npm skip dev dependencies)
   - **Start Command**: `npm run start`
   - **Instance Type**: **Free**
   - **Health Check Path**: `/health`
4. Add the required **Render Environment Variables** (see the complete table below), ensuring:
   - `NODE_ENV=production`
   - `RUN_WORKER_IN_API=true`
   - `COOKIE_SAME_SITE=none` (required for cross-site `HttpOnly; Secure; SameSite=None` refresh cookies between Vercel and Render)
   - 32+ character secrets generated via `openssl rand -hex 32` for `OTP_HMAC_SECRET`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET`
5. Deploy and verify `https://<your-render-service>.onrender.com/health` returns HTTP `200` with `"mongo":"connected"` and `"redis":"disabled"`.

> [!NOTE]
> **Render Free Cold-Start (~60s) Behavior:** Render spins down Free Web Services after 15 minutes of inactivity; the first request after idle takes up to ~60 seconds to boot, connect to Atlas, and run `reconcileActiveRequests()`. RaktSetu's frontend automatically displays the **"Waking up the server…"** (`ServerWakeOverlay`) screen polling `/health` with progressive backoff until the backend is ready, and restores authentication + active requests automatically.

---

### Step 3: Vercel Frontend (React 19 + Vite SPA)

1. In [Vercel](https://vercel.com), click **Add New…** → **Project** and import your `RaktSetu` repository.
2. Configure Project Settings:
   - **Framework Preset**: `Vite`
   - **Root Directory**: `client`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - Do not set `NODE_ENV` in Vercel; the build needs dev dependencies (`vite`, `typescript`).
3. SPA routing is already handled by `client/vercel.json` (rewrites `/(.*)` → `/index.html` so direct links like `/r/RS-XXXXXX` and `/live-data` never 404 on reload).
4. Add Vercel **Environment Variables**:
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com` *(exact Render URL, no trailing slash)*
5. Deploy and copy your production Vercel URL (e.g. `https://raktsetu.vercel.app`).
6. Back in **Render → Environment**, set:
   - `CORS_ORIGIN=https://raktsetu.vercel.app` (comma-separated if you also attach a custom domain)
   - `APP_BASE_URL=https://raktsetu.vercel.app`
   - *(Optional, for Vercel Preview URLs)* `CORS_ORIGIN_PREVIEW_REGEX=^https://raktsetu-.*\.vercel\.app$` (without enclosing slashes)

> [!IMPORTANT]
> Cross-site `POST /api/v1/auth/refresh` cookies (`HttpOnly; Secure; SameSite=None; Path=/api/v1/auth`) require **exact origin matching** in `CORS_ORIGIN` (wildcards `*` cannot be used with `credentials: true` in browsers) and HTTPS on both Vercel and Render.

---

### Step 4: Email delivery (login codes and alerts)

Login codes, donor alerts and requester updates go out by email. There is no SMS or WhatsApp sender: that needs a paid provider.

1. Create a free [Brevo](https://www.brevo.com) account, verify one sender address, and create an API key. (Resend also works, but it needs a verified domain to reach arbitrary recipients.)
2. In **Render → Environment** set:
   - `OTP_PROVIDER=email`
   - `EMAIL_PROVIDER=brevo`
   - `EMAIL_FROM=<your verified sender address>`
   - `BREVO_API_KEY=<key>`
   - `DEMO_ENABLED=true` (turns on the interactive demo; demo runs never send real email)

The server refuses to boot in production if `OTP_PROVIDER=email` is set without a real `EMAIL_PROVIDER`, its API key, and `EMAIL_FROM`.

Phone numbers are collected as contact details only. The email address is what proves an account, because there is no SMS provider to verify a phone.

`OTP_PROVIDER=demo` (code shown on screen) still exists for private demos, and `OTP_PROVIDER=console` is refused in production.

---

## 📋 Complete Environment Variable Reference

### Vercel (Frontend — `client/.env`)

| Variable | Required | Default / Example | Purpose |
|---|---|---|---|
| `VITE_API_URL` | **Yes (Prod)** | `https://raktsetu-api.onrender.com` | Backend origin (no trailing slash) used for Axios REST calls and EventSource SSE streams |

### Render / Backend (`server/.env`)

| Variable | Required | Default / Example | Purpose |
|---|---|---|---|
| `NODE_ENV` | **Yes** | `production` | Enables strict env validation, `Secure` cookies, and production guards |
| `PORT` | No | `5000` | HTTP listen port (Render injects `PORT` automatically) |
| `MONGODB_URI` | **Yes** | `mongodb+srv://.../raktsetu` | MongoDB Atlas M0 or replica-set connection string |
| `RUN_WORKER_IN_API` | No | `true` | `true` runs wave scheduler & `node-cron` inside the API process (Render); `false` delegates to `dist/scheduler.js` (Docker) |
| `CORS_ORIGIN` | **Yes (Prod)** | `https://raktsetu.vercel.app` | Primary comma-separated allowed CORS origins (`CLIENT_ORIGIN` supported as alias) |
| `CORS_ORIGIN_PREVIEW_REGEX` | No | `^https://raktsetu-.*\.vercel\.app$` | Optional JS regex string matching dynamic Vercel preview deployment origins |
| `CLIENT_ORIGIN` | Alias | `https://raktsetu.vercel.app` | Backward-compatibility alias for `CORS_ORIGIN` |
| `APP_BASE_URL` | **Yes (Prod)** | `https://raktsetu.vercel.app` | Public frontend URL embedded in notification deep links |
| `COOKIE_SAME_SITE` | No | `none` (prod) / `lax` (dev) | Refresh cookie `SameSite` policy (`none` \| `lax` \| `strict`) |
| `JWT_ACCESS_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char secret for signing 15m access JWTs |
| `JWT_REFRESH_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char secret for signing 7d rotating refresh JWTs |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Access token lifetime |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Refresh token & cookie lifetime |
| `OTP_HMAC_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char pepper for HMAC-SHA-256 OTP hashes in MongoDB TTL |
| `OTP_TTL_SECONDS` | No | `300` | OTP challenge expiry in seconds (default 5 min) |
| `OTP_PROVIDER` | **Yes (Prod)** | `email` (prod) / `console` (dev) | `email` \| `demo` \| `console` (`console` fails boot in production; `demo` needs `DEMO_ENABLED=true`) |
| `EMAIL_PROVIDER` | With `OTP_PROVIDER=email` | `brevo` | `brevo` \| `resend` \| `console` |
| `EMAIL_FROM` / `EMAIL_FROM_NAME` | With `OTP_PROVIDER=email` | `you@example.com` / `RaktSetu` | Verified sender address and display name |
| `BREVO_API_KEY` / `RESEND_API_KEY` | With the matching provider | secret | Email API key |
| `NOTIFY_PROVIDER` | No | `mock` | Donor alert channel. Only `mock` is implemented. |
| `ALLOW_REAL_SEND_TO_SEEDED` | No | `false` | Safety guard: keeps `isSeeded: true` donors isolated to `MockProvider` unless explicitly `true` |
| `DEMO_MODE` | No | `false` | Enables isolated `/api/v1/demo/*` sandbox tour and fast wave timers |
| `FAST_FORWARD_WAVE_SECONDS` | No | `6` | Wave interval in seconds when `DEMO_MODE=true` |

---

## ✅ Post-Deploy Smoke-Test Checklist

Run these 7 checks after deploying Atlas + Render + Vercel:

1. **Health Endpoint (`GET /health`):**
   - Visit `https://<your-render-service>.onrender.com/health`.
   - Verify HTTP `200` and JSON `{ "ok": true, "status": "ok", "redis": "disabled", "mongo": "connected", "uptime": <number> }`.
2. **Cold-Start Wake Screen:**
   - Open your Vercel URL after Render has been idle (or simulate a sleeping response). Confirm **"Waking up the server…"** (`Free hosting sleeps when idle; this takes up to ~60 s`) appears cleanly and disappears automatically once `/health` reports `ok: true`.
3. **OTP Send & Verify (Demo Mode):**
   - Request an OTP on `/request` or `/donor` and confirm the 6-digit code is shown on screen, then verify it.
4. **Cross-Site Cookie Persistence Across Reload:**
   - Refresh the browser (`Cmd+R` / `F5`) while logged in. Confirm DevTools Network shows `POST /api/v1/auth/refresh` returning `200` (with `Set-Cookie: ... HttpOnly; Secure; SameSite=None; Path=/api/v1/auth`) or `GET /api/v1/auth/me` restoring your session without logging out.
5. **Emergency Request & Wave Escalation:**
   - Submit an emergency request and verify redirect to `/r/:code` (`RS-XXXXXX`) and Wave 1 dispatch.
6. **SSE Live Updates + Reconnect Sync:**
   - Open `/r/:code` and verify the `EventSource` stream connects directly to `https://<your-render-service>.onrender.com/api/v1/requests/<id>/stream` with `200 text/event-stream` and periodic `: ping` keep-alives. Briefly toggle offline in DevTools and back online; confirm reconnect passes `lastEventId` and triggers a state sync.
7. **Seeded Donor Mock Isolation:**
   - Trigger waves with seeded donors present in MongoDB and verify Render logs show seeded donors (`isSeeded: true`) routing strictly to `MockProvider` with no outbound provider calls.

---

## ⏱️ Optional External Keep-Warm Cron

- If you want snappier demo responsiveness during portfolio reviews, you can configure a free external monitor (such as [cron-job.org](https://cron-job.org) or [UptimeRobot](https://uptimerobot.com)) to `GET https://<your-render-service>.onrender.com/health` every **10–14 minutes** (note: Render Free Web Services still enforce monthly free instance hours).
- **Important:** RaktSetu does **NOT** depend on an external keep-warm ping for correctness—even if Render sleeps for hours, the `ServerWakeOverlay` wakes the API cleanly on arrival and `reconcileActiveRequests()` immediately catches up overdue expirations and pending waves from MongoDB on boot.

---

## 🐳 Self-Hosted Docker Compose + Caddy Reverse Proxy

For single-VPS / self-hosted production (DigitalOcean, Hetzner, AWS EC2) with automatic Let's Encrypt HTTPS, RaktSetu uses `docker-compose.prod.yml` and `Caddyfile`:

- **`server` container:** Runs the Express REST + SSE API with **`RUN_WORKER_IN_API=false`** so HTTP request handling and SSE streams stay isolated from background cron/timer load.
- **`worker` container:** Runs **`node dist/scheduler.js`** (`npm run start:worker`), connecting to MongoDB, running `reconcileActiveRequests()` on boot, and executing wave timers + fast background reconciliation sweeps.
- **`caddy` container:** Serves `Caddyfile` on ports `80`/`443` with automatic TLS and `flush_interval -1` on `/api/*` so SSE streams are never buffered.

### Launch Self-Hosted Stack

1. Create a root `.env` from `.env.example` and set:
   ```env
   DOMAIN=raktsetu.example.com
   CORS_ORIGIN=https://raktsetu.example.com
   APP_BASE_URL=https://raktsetu.example.com
   RUN_WORKER_IN_API=false
   OTP_HMAC_SECRET=<openssl rand -hex 32>
   JWT_ACCESS_SECRET=<openssl rand -hex 32>
   JWT_REFRESH_SECRET=<openssl rand -hex 32>
   OTP_PROVIDER=email
   EMAIL_PROVIDER=brevo
   EMAIL_FROM=you@example.com
   BREVO_API_KEY=<your key>
   DEMO_ENABLED=true
   NOTIFY_PROVIDER=mock
   ```
2. Build and start all production containers (`mongo`, `server`, `worker`, `client`, `caddy`):
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. Verify status and logs:
   ```bash
   docker compose -f docker-compose.prod.yml ps
   docker compose -f docker-compose.prod.yml logs -f server worker
   ```

*(For local multi-container testing without TLS, run `docker compose up -d --build` using `docker-compose.yml`.)*
