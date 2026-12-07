# RaktSetu

[![CI](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml/badge.svg)](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml)

RaktSetu (रक्तसेतु, "blood bridge") is a web app for finding blood donors in an emergency. A requester describes what they need and where. The server alerts eligible donors in widening rings around the hospital (5 km, then 15, 30 and 50), and the requester watches acceptances arrive live. Donor contact details stay hidden until the donor accepts.

The interesting engineering is in the backend: geospatial matching, a scheduler that survives restarts without Redis, and a slot-claim that stays correct when dozens of donors reply at once. There is no real user base behind it, so the hosted version runs on simulated donors. That is stated in the app and below.

**Live site:** _add the Vercel URL after deploying_ · **API health:** `/health`

The API runs on a free Render instance that sleeps after 15 idle minutes. The first request can take 30-60 seconds; the UI shows a wake-up screen while it boots.

## What you can do on the site

- **Guided demo** (`/` → "Run the demo"). Pick a scenario and step through a simulated request one screen at a time: the search circle grows, donors are alerted, two of them accept on a phone mock-up, and the family's phone unlocks their numbers. Each step is one plain sentence; the map, ranking scores and audit log sit underneath for anyone who wants the detail. Demo donors are generated and nothing is sent to real people. Demo data is isolated and deleted after 24 hours.
- **Simulation report.** At the end of a demo you get numbers for that run: donors alerted, declined, confirmed, waitlisted, and time per wave. It compares dispatch time against phoning donors by hand. The minutes-per-call figure is an adjustable assumption, labelled as one.
- **Live data** (`/live-data`). Read-only view of the actual database: document counts per collection, the latest requests, and the most recent audit events with their hashes. It polls every 3 seconds, so you can start a demo in one tab and watch rows appear in another. It exposes no personal data.
- **Real requests and registration.** Create a request, register as a donor, and see live status on `/r/:code`. The hospital field searches OpenStreetMap for nearby hospitals and blood banks and uses their real coordinates. Donors share their location once at sign-up (rounded to about 1 km, or a city if they decline), so a later request near them alerts them by email. A requester is never alerted about their own request.
- **Email.** Login codes, donor alerts and requester updates are real emails when an email provider is configured (see [Delivery](#delivery-what-is-real-and-what-is-not)). Donors are alerted by email only.
- **Accounts that last.** Real accounts and donor profiles are kept until the person deletes them. A number or email that already belongs to a member can't sign up again; the site sends them to sign in. A donor who signs in later sees **Requests near you**, the open requests they were alerted to, and can accept or decline there.

## How it works

```mermaid
flowchart LR
    subgraph Client["Client (Vercel): React 19, Vite, Tailwind, Leaflet"]
        WEB["Request flow, live dashboard, demo, /live-data"]
    end
    subgraph Server["API (Render): Express + TypeScript"]
        API["REST + SSE (/api/v1)"]
        SCHED["Wave scheduler\nnode-cron + persisted nextWaveAt"]
        ACCEPT["Atomic slot claim"]
        MAIL["Email sender\nBrevo / Resend / console"]
    end
    subgraph Data["MongoDB Atlas"]
        DB[("users, donors, requests,\nacceptances, notifications")]
        AUDIT[("audit events\nSHA-256 hash chain")]
    end
    OSM["OpenStreetMap Overpass"]

    WEB -->|HTTPS| API
    API -->|text/event-stream| WEB
    API --> SCHED --> DB
    API --> ACCEPT --> DB
    ACCEPT --> AUDIT
    SCHED --> MAIL
    API --> OSM
```

A request moves through `OPEN → MATCHING → PARTIALLY_FULFILLED → FULFILLED` (or `EXPIRED`/`CANCELLED`). Wave 1 alerts the closest, best-ranked eligible donors. If units are still missing when the wave timer fires, the next ring is alerted. Each alert carries a signed link, so a donor can accept without an account.

## Design decisions

### Scheduler without Redis
Job queues like BullMQ need Redis, and the free Redis tiers don't fit: Render's is 25 MB and in-memory only, and Upstash's 500k commands/month is burned by idle workers polling. Plain `setTimeout` loses everything when a free instance sleeps.

Instead the schedule lives on the request document (`nextWaveAt`, `currentWave`, expiry). Timers are an optimisation; a `node-cron` sweep claims due waves with a conditional `findOneAndUpdate`, so two processes can't dispatch the same wave. On boot, `reconcileActiveRequests()` expires overdue requests and schedules only the next pending wave. Code: [`waveService.ts`](server/src/services/waveService.ts), [`scheduler.ts`](server/src/scheduler.ts).

On a free host the process sleeps, so [`keepalive.yml`](.github/workflows/keepalive.yml) pings `/health` every 10 minutes from GitHub Actions (set the `API_URL` repository variable).

### Slot claim without transactions
When 50 donors reply to a request that needs 2 units, exactly 2 must win. Multi-document transactions need a replica set and add retry logic; Atlas M0 is fine with single-document atomics, so:

1. Claim the `(request, donor)` pair in `Acceptance` with an upsert, so one donor can't count twice.
2. Increment the counter only if there is room:
   ```ts
   RequestModel.findOneAndUpdate(
     { _id, unitsConfirmed: { $lt: unitsNeeded }, state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] } },
     { $inc: { unitsConfirmed: 1 } },
     { new: true }
   );
   ```
3. A non-null result means the donor is `ACCEPTED`; null means `WAITLISTED`.

Code: [`acceptService.ts`](server/src/services/acceptance/acceptService.ts).

### Who may accept
`POST /requests/:id/accept` needs either a signed respond token from the alert (JWT, 24 h, bound to one request and donor) or a logged-in donor, and that donor must actually have been notified for that request. Without one of these it returns 401/403. The demo's simulated accept is restricted to the demo request's owner and goes through the same accept code as a real one.

### Login and its limits
Login is a six-digit code sent by email: HMAC-SHA256 stored in a TTL collection, constant-time compare, deleted on first use, 30 s resend cooldown, lockout after 5 wrong attempts, per-phone and per-IP hourly caps. Refresh tokens rotate, and reuse of an old one revokes the whole family.

**Phone numbers are not verified.** Free tiers have no SMS, so the email address is the verified identity and the phone is a contact number. Existing accounts get codes at the email on file; new numbers must supply an email. This is fine for a portfolio project and not enough for real clinical use.

### Audit log
Every state change appends an `AuditEvent` containing the hash of the previous event, so edits to history are detectable. Production and each demo run are separate chains. The `/live-data` page shows the latest links.

### Matching
`$geoNear` on a `2dsphere` index, filtered by blood-group compatibility and donation-interval eligibility, then ranked on proximity (40%), past response rate (25%), exact blood-group match (15%), recent activity (10%) and how recently the donor was alerted (10%). Details in [`ranking.ts`](server/src/services/matching/ranking.ts) and [`candidateQuery.ts`](server/src/services/matching/candidateQuery.ts).

## Delivery: what is real and what is not

| Piece | Status |
| --- | --- |
| Login codes, donor alerts, requester updates | **Real email** via Brevo or Resend when `EMAIL_PROVIDER` is set |
| WhatsApp / SMS | **Not used.** Real donors are alerted by email. Alerts to simulated (seeded and demo) donors go to a mock provider and are never sent |
| Donors and requests in the hosted demo | **Simulated.** Generated per scenario and clearly labelled |
| Hospital lookup | **Real** OpenStreetMap data (cached 10 min); falls back to a manual entry when the service is down |
| Database, scheduler, accept logic, audit chain | **Real**, the same code paths the demo uses |

Production boot refuses `OTP_PROVIDER=console` and any secret shorter than 32 characters. Seeded donors can never be sent real messages in production.

## Measured results

Measured on Docker `mongo:7.0`; method and raw output in [`docs/benchmarks.md`](docs/benchmarks.md). Re-run with `npm run benchmark`.

**50-way contention** ([`acceptContention.test.ts`](server/tests/concurrency/acceptContention.test.ts)): 50 simultaneous accepts for 2 units gave `confirmed=2, waitlisted=48, overAllocation=0` in 37 ms.

**100,000-donor matching** (`$geoNear` + eligibility + user `$lookup`, 100 timed runs): p50 203 ms, p95 312 ms overall; the 5 km wave has p95 57 ms. `explain` confirms `GEO_NEAR_2DSPHERE` on `location_2dsphere`.

## Run it locally

```bash
cp .env.example .env
cp server/.env.example server/.env
cp client/.env.example client/.env
docker compose up -d
```

This starts MongoDB 7 (27017), the API (5001), a separate scheduler worker, and the client on Nginx (3000). With the default `OTP_PROVIDER=console` and `EMAIL_PROVIDER=console`, login codes and emails are printed to the API log.

Without Docker (MongoDB running locally, Node 20+):

```bash
cd server && npm install && npm run dev      # API + in-process scheduler
cd client && npm install && npm run dev      # Vite on :5173
cd server && npm run seed 5000               # optional: 5,000 synthetic donors
```

Tests (the integration and concurrency suites need MongoDB):

```bash
cd server && npm test
cd server && npm run test:concurrency
cd client && npm test
```

CI ([`ci.yml`](.github/workflows/ci.yml)) typechecks and builds both packages, runs the server suite against `mongo:7.0`, runs the contention test as its own job, audits client dependencies, and scans for committed secrets.

## Deploy

Free-tier path: MongoDB Atlas M0, Render web service for `server/` (`RUN_WORKER_IN_API=true`, `COOKIE_SAME_SITE=none`), Vercel for `client/`. Step-by-step instructions, the email setup and a smoke-test checklist are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). A single-VPS setup is in [`docker-compose.prod.yml`](docker-compose.prod.yml) with a [`Caddyfile`](Caddyfile).

### Configuration

The full list is in [`server/.env.example`](server/.env.example) and [`server/src/config/env.ts`](server/src/config/env.ts). The ones that matter most:

| Variable | Notes |
| --- | --- |
| `MONGODB_URI` | Atlas or local |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET` | ≥ 32 chars in production (`openssl rand -hex 32`) |
| `CORS_ORIGIN`, `APP_BASE_URL` | Frontend origin; `APP_BASE_URL` is used in links inside emails |
| `OTP_PROVIDER` | `email` for real codes, `demo` for on-screen codes (needs `DEMO_ENABLED=true`), `console` for dev only |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `BREVO_API_KEY` / `RESEND_API_KEY` | Required when `OTP_PROVIDER=email` |
| `DEMO_ENABLED` | Turns on `/api/v1/demo/*` |
| `RUN_WORKER_IN_API` | `true` on Render; `false` when running `dist/scheduler.js` separately |
| `VITE_API_URL` | Client build variable pointing at the API |

## Limitations

- The hosted site has no real donors. Everything beyond the email channel is simulated, and the demo says so.
- Phone numbers are unverified contact details (see above).
- Eligibility checks use self-declared answers (90/120-day intervals, age 18-65, ≥ 45 kg). This is not a medical service; staff at a blood bank decide final eligibility.
- Using it with real patients and donors would additionally need privacy-law review (India's DPDP Act), consent copy, and a verified SMS/WhatsApp channel.

## Credits

The idea comes from the Rakt Khoj pitch concept; this is an independent implementation.
