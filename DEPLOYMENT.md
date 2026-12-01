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

## 🌐 Free-Tier Cloud Deployment (Atlas M0 + Render + Vercel + Twilio)

```
Step 1: MongoDB Atlas M0  ──►  Step 2: Render Free API  ──►  Step 3: Vercel SPA  ──►  Step 4: Twilio Sandbox Webhook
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
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm run start`
   - **Instance Type**: **Free**
   - **Health Check Path**: `/health`
4. Add the required **Render Environment Variables** (see the complete table below), ensuring:
   - `NODE_ENV=production`
   - `RUN_WORKER_IN_API=true`
   - `COOKIE_SAME_SITE=none` (required for cross-site `HttpOnly; Secure; SameSite=None` refresh cookies between Vercel and Render)
   - `PUBLIC_API_URL=https://<your-render-service>.onrender.com` (exact origin, no trailing slash — required for Twilio `X-Twilio-Signature` validation behind Render's TLS proxy)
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
3. SPA routing is already handled by `client/vercel.json` (rewrites `/(.*)` → `/index.html` so direct links like `/r/RS-XXXXXX` and `/admin` never 404 on reload).
4. Add Vercel **Environment Variables**:
   - `VITE_API_URL` = `https://<your-render-service>.onrender.com` *(exact Render URL, no trailing slash)*
   - `VITE_APP_NAME` = `RaktSetu`
5. Deploy and copy your production Vercel URL (e.g. `https://raktsetu.vercel.app`).
6. Back in **Render → Environment**, set:
   - `CORS_ORIGIN=https://raktsetu.vercel.app` (comma-separated if you also attach a custom domain)
   - `APP_BASE_URL=https://raktsetu.vercel.app`
   - *(Optional, for Vercel Preview URLs)* `CORS_ORIGIN_PREVIEW_REGEX=^https://raktsetu-.*\.vercel\.app$` (without enclosing slashes)

> [!IMPORTANT]
> Cross-site `POST /api/v1/auth/refresh` cookies (`HttpOnly; Secure; SameSite=None; Path=/api/v1/auth`) require **exact origin matching** in `CORS_ORIGIN` (wildcards `*` cannot be used with `credentials: true` in browsers) and HTTPS on both Vercel and Render.

---

### Step 4: Twilio WhatsApp Sandbox & Inbound Webhook

RaktSetu defaults to `OTP_PROVIDER=twilio_whatsapp` in production so real 6-digit OTPs can be delivered over WhatsApp with a free Twilio trial (no credit card required for trial).

1. In the [Twilio Console](https://console.twilio.com), open **Messaging → Try it out → Send a WhatsApp message**.
2. Copy your **Account SID**, **Auth Token**, and your two-word **Sandbox Join Code** (`join <keyword>`).
3. In **Sandbox Settings → When a message comes in**, set the webhook URL to:
   ```text
   https://<your-render-service>.onrender.com/api/v1/webhooks/whatsapp
   ```
   Set the HTTP method to **`POST`**.
4. Configure these variables in **Render → Environment**:
   - `OTP_PROVIDER=twilio_whatsapp`
   - `TWILIO_ACCOUNT_SID=AC...`
   - `TWILIO_AUTH_TOKEN=...`
   - `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`
   - `TWILIO_SANDBOX_JOIN_CODE=<two-words>`
   - `PUBLIC_API_URL=https://<your-render-service>.onrender.com`

#### Official Twilio WhatsApp Sandbox Rules
- **Shared Sandbox Number:** `+1 415 523 8886` (`whatsapp:+14155238886`).
- **Opt-In Required:** Every recipient must first send `join <keyword>` from WhatsApp to `+1 415 523 8886`.
- **24-Hour Customer Service Window:** An inbound message opens a 24-hour window for free-form messages. Outside 24 hours, free-form messages fail with **Twilio Error `63016`** unless you configure a pre-approved Content API template (`TWILIO_OTP_CONTENT_SID=HX...`) or the user sends a fresh inbound message.
- **72-Hour Sandbox Expiry:** Sandbox sessions expire **72 hours** after joining; sending after expiry fails with **Twilio Error `63015`** (RaktSetu surfaces `SANDBOX_NOT_JOINED` with a `wa.me` join prompt).
- **Rate Limit:** Shared sandbox throughput is capped at **1 outbound message every 3 seconds**.

*(Optional Alternative: Set `OTP_PROVIDER=meta_cloud` and supply `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_OTP_TEMPLATE_NAME`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, and `WHATSAPP_APP_SECRET` to use Meta's free `+1 555` developer test number, limited to 5 manually verified recipient numbers.)*

---

## 📋 Complete Environment Variable Reference

### Vercel (Frontend — `client/.env`)

| Variable | Required | Default / Example | Purpose |
|---|---|---|---|
| `VITE_API_URL` | **Yes (Prod)** | `https://raktsetu-api.onrender.com` | Backend origin (no trailing slash) used for Axios REST calls and EventSource SSE streams |
| `VITE_APP_NAME` | No | `RaktSetu` | Application title shown in UI branding |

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
| `PUBLIC_API_URL` | **Yes (Webhooks)** | `https://raktsetu-api.onrender.com` | Exact public API origin (no trailing slash) for Twilio `X-Twilio-Signature` validation |
| `COOKIE_SAME_SITE` | No | `none` (prod) / `lax` (dev) | Refresh cookie `SameSite` policy (`none` \| `lax` \| `strict`) |
| `JWT_ACCESS_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char secret for signing 15m access JWTs |
| `JWT_REFRESH_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char secret for signing 7d rotating refresh JWTs |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | Access token lifetime |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Refresh token & cookie lifetime |
| `OTP_HMAC_SECRET` | **Yes (Prod)** | `openssl rand -hex 32` | ≥ 32-char pepper for HMAC-SHA-256 OTP hashes in MongoDB TTL |
| `OTP_TTL_SECONDS` | No | `300` | OTP challenge expiry in seconds (default 5 min) |
| `OTP_PROVIDER` | No | `twilio_whatsapp` (prod) / `console` (dev) | `twilio_whatsapp` \| `meta_cloud` \| `console` \| `demo` (`console` fails boot in production) |
| `NOTIFY_PROVIDER` | No | `mock` | Donor alert channel: `mock` \| `twilio_whatsapp` \| `twilio` \| `whatsapp_cloud` \| `meta_cloud` \| `sms` |
| `ALLOW_REAL_SEND_TO_SEEDED` | No | `false` | Safety guard: keeps `isSeeded: true` donors isolated to `MockProvider` unless explicitly `true` |
| `ADMIN_PHONES` | No | `+919876543210` | Comma-separated E.164 phone allowlist allowed to hold the `admin` role |
| `TWILIO_ACCOUNT_SID` | If Twilio | `AC...` | Twilio Account SID |
| `TWILIO_AUTH_TOKEN` | If Twilio | `...` | Twilio Auth Token (also validates inbound webhook signatures) |
| `TWILIO_WHATSAPP_FROM` | If Twilio | `whatsapp:+14155238886` | Twilio WhatsApp sender (`whatsapp:+...`) |
| `TWILIO_SANDBOX_JOIN_CODE` | If Sandbox | `<two-words>` | Sandbox keyword shown to users for `join <keyword>` opt-in |
| `TWILIO_OTP_CONTENT_SID` | No | `HX...` | Optional Content API template SID for outside-24h WhatsApp OTP delivery |
| `WHATSAPP_CLOUD_API_URL` | If Meta | `https://graph.facebook.com/v20.0` | Meta Graph API base URL |
| `WHATSAPP_PHONE_NUMBER_ID` | If Meta | `...` | Meta WhatsApp phone number ID |
| `WHATSAPP_ACCESS_TOKEN` | If Meta | `...` | Meta System User permanent access token |
| `WHATSAPP_OTP_TEMPLATE_NAME` | If Meta | `otp_verification` | Approved Meta `AUTHENTICATION` template name |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | If Meta | `...` | Verify token for Meta `GET /api/v1/webhooks/whatsapp` challenge |
| `WHATSAPP_APP_SECRET` | If Meta | `...` | Meta App Secret for `X-Hub-Signature-256` verification |
| `DEMO_MODE` | No | `false` | Enables isolated `/api/v1/demo/*` sandbox tour and fast wave timers |
| `FAST_FORWARD_WAVE_SECONDS` | No | `6` | Wave interval in seconds when `DEMO_MODE=true` |

---

## ✅ Post-Deploy Smoke-Test Checklist

Run these 8 checks after deploying Atlas + Render + Vercel + Twilio:

1. **Health Endpoint (`GET /health`):**
   - Visit `https://<your-render-service>.onrender.com/health`.
   - Verify HTTP `200` and JSON `{ "ok": true, "status": "ok", "redis": "disabled", "mongo": "connected", "uptime": <number> }`.
2. **Cold-Start Wake Screen:**
   - Open your Vercel URL after Render has been idle (or simulate a sleeping response). Confirm **"Waking up the server…"** (`Free hosting sleeps when idle; this takes up to ~60 s`) appears cleanly and disappears automatically once `/health` reports `ok: true`.
3. **Real OTP Send & Verify:**
   - Send `join <TWILIO_SANDBOX_JOIN_CODE>` to `+1 415 523 8886` from your test phone, request an OTP on `/request` or `/donor`, and verify the 6-digit code received on WhatsApp.
4. **Cross-Site Cookie Persistence Across Reload:**
   - Refresh the browser (`Cmd+R` / `F5`) while logged in. Confirm DevTools Network shows `POST /api/v1/auth/refresh` returning `200` (with `Set-Cookie: ... HttpOnly; Secure; SameSite=None; Path=/api/v1/auth`) or `GET /api/v1/auth/me` restoring your session without logging out.
5. **Emergency Request & Wave Escalation:**
   - Submit an emergency request and verify redirect to `/r/:code` (`RS-XXXXXX`) and Wave 1 dispatch.
6. **SSE Live Updates + Reconnect Sync:**
   - Open `/r/:code` and verify the `EventSource` stream connects directly to `https://<your-render-service>.onrender.com/api/v1/requests/<id>/stream` with `200 text/event-stream` and periodic `: ping` keep-alives. Briefly toggle offline in DevTools and back online; confirm reconnect passes `lastEventId` and triggers a state sync.
7. **Seeded Donor Mock Isolation:**
   - Trigger waves with seeded donors present in MongoDB and verify Render logs show seeded donors (`isSeeded: true`) routing strictly to `MockProvider` with zero real Twilio/WhatsApp calls.
8. **Inbound Twilio WhatsApp Webhook:**
   - Reply `YES` (or `NO`) from your joined WhatsApp test device to an outbound alert, or send a signed Twilio webhook test to `POST ${PUBLIC_API_URL}/api/v1/webhooks/whatsapp`. Verify `200` TwiML response and idempotent acceptance/decline recording (while unsigned requests fail closed with `401`).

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
   PUBLIC_API_URL=https://raktsetu.example.com
   RUN_WORKER_IN_API=false
   OTP_HMAC_SECRET=<openssl rand -hex 32>
   JWT_ACCESS_SECRET=<openssl rand -hex 32>
   JWT_REFRESH_SECRET=<openssl rand -hex 32>
   OTP_PROVIDER=twilio_whatsapp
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
