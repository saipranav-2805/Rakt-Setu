<div align="center">

# RaktSetu

**Emergency blood-donor matching that alerts the nearest eligible donors first, widens the search on a timer, and confirms exactly as many donors as the patient needs.**

[![CI](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml/badge.svg)](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-2dsphere-47A248?logo=mongodb&logoColor=white)

[**Live site**](https://raktsetu-pranav.vercel.app) · [Architecture](#architecture) · [Engineering decisions](#engineering-decisions) · [Benchmarks](docs/benchmarks.md) · [Run locally](#run-locally)

<img src="docs/images/home.png" alt="RaktSetu home page: what the project does, the live demo and a particle blood drop" width="900">

</div>

## The problem

When a patient in India needs blood urgently, the family usually forwards the same message through WhatsApp groups and phones strangers one by one. Nobody knows who has already been asked, nearby donors hear about it late, and once a donor says yes their number is out there for good.

RaktSetu (रक्तसेतु, "blood bridge") turns that into one request:

1. The requester picks the blood group, the units needed and the hospital.
2. Eligible donors within **5 km** are emailed first. If the request is still short, the circle grows to **15, 30 and 50 km** on a timer.
3. When donors accept, exactly as many as the patient needs are confirmed. Everyone else is put on standby.
4. A donor's phone number is shown to the family only after that donor accepts.

## Highlights

| Area | What it does and how it was checked |
| --- | --- |
| **No over-booking under load** | 50 simultaneous accepts for 2 units gave **2 confirmed, 48 waitlisted, 0 over-allocated**, in 37 ms. This is done with single-document atomic updates and no transactions. |
| **Fast geospatial matching** | Against **100,000 donors**, the 5 km first wave runs in **57 ms at p95**, and every wave stays under **320 ms**. The query uses `$geoNear` on a `2dsphere` index, confirmed with `explain()`. |
| **Survives restarts** | The wave schedule is stored on the request itself. After the server sleeps or crashes, it picks up the next wave without Redis or a job queue. |
| **Tamper-evident history** | Every change of state is appended to a SHA-256 hash chain, so editing any past record breaks the chain. |
| **Instant hospital search** | 56,980 hospitals and blood banks from OpenStreetMap ship with the site as small map tiles on Vercel's CDN. A search loads only the tiles around the person and lists the nearest in under 100 ms once location is shared, even while the API is still waking up. |
| **Real delivery** | Sign-in codes and donor alerts go out as real email through Brevo. Simulated donors can never be messaged. |
| **Tested in CI** | 110 server test cases (unit, integration, a 50-way concurrency test) run against MongoDB 7, plus client tests, type checks, dependency audits and a secrets scan. |

## See it working

<div align="center">
<img src="docs/images/demo.gif" alt="Guided demo: the search circle grows, donors get an email, two accept, and the family's phone unlocks their numbers" width="880">
<br>
<sub>The guided demo runs a real request through the production server, using generated donors. Nobody is contacted.</sub>
</div>

<br>

<table>
  <tr>
    <td width="50%"><img src="docs/images/request.png" alt="Request form with blood group compatibility"><br><sub><b>Request flow.</b> It shows which donor groups are compatible, has an "only this group" option, and lists the nearest hospitals and blood banks instantly.</sub></td>
    <td width="50%"><img src="docs/images/live-data.png" alt="Live database view with collection counts and recent requests"><br><sub><b>Live data.</b> A read-only view of the production database: record counts, the latest requests and the audit hash chain, refreshed every 3 seconds.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/tour.png" alt="Guided site tour highlighting the matching map"><br><sub><b>Site tour.</b> A 6-step walkthrough. The highlight glides between parts of the page.</sub></td>
    <td width="50%"><img src="docs/images/mobile.png" alt="Home page, demo and donor sign-up on mobile"><br><sub><b>Mobile.</b> Every screen works on a phone.</sub></td>
  </tr>
</table>

## Architecture

```mermaid
flowchart LR
    U["Browser<br/>React 19 SPA on Vercel"]

    subgraph API["Express + TypeScript API on Render"]
        REST["REST /api/v1<br/>+ SSE stream"]
        SCHED["Wave scheduler<br/>node-cron + nextWaveAt"]
        MATCH["Matching<br/>$geoNear, eligibility, ranking"]
        CLAIM["Atomic slot claim"]
        NOTIFY["Notifier"]
        REST --> MATCH
        SCHED --> MATCH --> NOTIFY
        REST --> CLAIM
    end

    subgraph DATA["MongoDB Atlas"]
        DB[("users, donors, requests,<br/>notifications, acceptances")]
        AUDIT[("audit events<br/>SHA-256 hash chain")]
    end

    U <-->|"HTTPS + live updates"| REST
    U -->|"nearby hospitals"| TILES["OpenStreetMap hospital tiles<br/>static files on Vercel CDN"]
    MATCH --> DB
    CLAIM --> DB
    CLAIM --> AUDIT
    NOTIFY --> BREVO["Brevo email"]
    REST --> NOM["OpenStreetMap Nominatim<br/>city and pincode for sign-up"]
```

### Life of a request

```mermaid
sequenceDiagram
    autonumber
    actor R as Requester
    participant API as API
    participant DB as MongoDB
    participant E as Email (Brevo)
    actor D as Donors

    R->>API: Create request (B+, 2 units, hospital)
    API->>DB: Save request, schedule wave 1
    API->>DB: $geoNear within 5 km, filter eligible, rank
    API->>E: Alert top candidates
    E-->>D: Email with signed accept link
    Note over API,DB: Still short when the timer fires?<br/>Wave 2 at 15 km, then 30 km, then 50 km
    D->>API: Accept (signed token, 24 h)
    API->>DB: Atomic claim: $inc only if unitsConfirmed < unitsNeeded
    alt slot available
        API-->>D: Confirmed
        API-->>R: SSE update, donor's number unlocked
    else request full
        API-->>D: On standby
    end
    API->>DB: Append audit event (hash of previous event)
```

### Request states

```mermaid
stateDiagram-v2
    direction LR
    [*] --> OPEN
    OPEN --> MATCHING: wave 1 sent
    MATCHING --> PARTIALLY_FULFILLED: some units confirmed
    MATCHING --> FULFILLED
    PARTIALLY_FULFILLED --> FULFILLED: all units confirmed
    MATCHING --> EXPIRED
    PARTIALLY_FULFILLED --> EXPIRED: time ran out
    OPEN --> CANCELLED
    MATCHING --> CANCELLED
    PARTIALLY_FULFILLED --> CANCELLED
    FULFILLED --> [*]
    EXPIRED --> [*]
    CANCELLED --> [*]
```

Requests start as `OPEN`; the internal `DRAFT`, `VERIFYING` and `REJECTED` states are left out of the diagram. Allowed transitions are enforced in one place ([`requestStates.ts`](server/src/constants/requestStates.ts), [`transition.ts`](server/src/services/stateMachine/transition.ts)). Any other move is rejected.

## Engineering decisions

<details open>
<summary><b>Exactly N donors, without transactions</b></summary>

<br>

When 50 donors reply to a request that needs 2 units, exactly 2 must win. Multi-document transactions need a replica set and retry logic. Single-document atomic updates are enough here:

1. Upsert the `(request, donor)` pair in `Acceptance`, so one donor can't be counted twice.
2. Increment the counter only while there is room:

   ```ts
   RequestModel.findOneAndUpdate(
     { _id, unitsConfirmed: { $lt: unitsNeeded }, state: { $in: ['OPEN', 'MATCHING', 'PARTIALLY_FULFILLED'] } },
     { $inc: { unitsConfirmed: 1 } },
     { new: true }
   );
   ```
3. A document back means the donor is `ACCEPTED`. `null` means `WAITLISTED`.

Code: [`acceptService.ts`](server/src/services/acceptance/acceptService.ts) · Test: [`acceptContention.test.ts`](server/tests/concurrency/acceptContention.test.ts)
</details>

<details>
<summary><b>A scheduler that survives sleep, without Redis</b></summary>

<br>

BullMQ-style queues need Redis, and free Redis tiers either lose their data when they restart or run out of commands to idle polling. A plain `setTimeout` is gone the moment a free instance sleeps.

So the schedule lives on the request document (`currentWave`, `nextWaveAt`, expiry). The scheduler runs inside the API process, and its timers are only a fast path. A `node-cron` sweep claims due waves with a conditional `findOneAndUpdate`, so two processes can never send the same wave. On boot, `reconcileActiveRequests()` expires overdue requests and schedules only the next pending wave.

Code: [`waveService.ts`](server/src/services/waveService.ts), [`server.ts`](server/src/server.ts) · Test: [`restartReconciliation.test.ts`](server/tests/integration/restartReconciliation.test.ts)
</details>

<details>
<summary><b>Matching and ranking</b></summary>

<br>

`$geoNear` on a `2dsphere` index, filtered by blood-group compatibility and the gap since a donor last gave blood (90 days for men, 120 for women). Candidates are ranked on:

| Signal | Weight |
| --- | --- |
| Proximity | 40% |
| Past response rate | 25% |
| Exact blood-group match | 15% |
| Recent activity | 10% |
| How recently they were last alerted (to avoid alert fatigue) | 10% |

The requester can limit the search to the identical group when a doctor asks for it.

Code: [`candidateQuery.ts`](server/src/services/matching/candidateQuery.ts), [`ranking.ts`](server/src/services/matching/ranking.ts)
</details>

<details>
<summary><b>Hospital search that never waits on a server</b></summary>

<br>

The first version asked the public Overpass API for hospitals on every search. Those servers are volunteer-run and often busy, and the request also had to wait for the free API instance to wake, so a family could wait minutes in an emergency.

Now a build script downloads every hospital and blood bank in India from OpenStreetMap once and writes them as 322 one-degree tiles (about 45 KB compressed at most). The browser loads the one to four tiles around the person from the CDN, measures distances itself, and widens from 10 km to 25 km in smaller towns.

Code: [`facilities.ts`](client/src/services/facilities.ts), [`build-facilities.mjs`](client/scripts/build-facilities.mjs)
</details>

<details>
<summary><b>Authentication and abuse limits</b></summary>

<br>

- Sign-in is a six-digit email code. It is stored as an HMAC-SHA256 hash in a TTL collection, compared in constant time, deleted on first use, limited to one resend every 30 s, and locked after 5 wrong attempts. There are hourly caps per phone and per IP.
- Refresh tokens rotate. Reusing an old one revokes the whole token family.
- Accepting a request needs either the signed link from the alert (JWT, 24 h, tied to one request and one donor) or a signed-in donor who was actually alerted for that request.
- Sending the same emergency request twice (a double tap, or a retry after a timeout) returns the first one, using an idempotency key backed by a unique index.
- One account per person. A phone number or email that already belongs to a member is sent to sign in instead.
- In production, the server refuses to start with console OTP or with any secret shorter than 32 characters.
</details>

<details>
<summary><b>Tamper-evident audit log</b></summary>

<br>

Every change of state adds an `AuditEvent` that stores the hash of the event before it. Changing any past row breaks every hash after it. Production and each demo run keep separate chains, and the `/live-data` page shows the most recent links.

Code: [`services/audit`](server/src/services/audit) · Test: [`hashChain.test.ts`](server/tests/unit/hashChain.test.ts)
</details>

## Measured results

Measured against a local MongoDB 7.0. Method and raw output are in [`docs/benchmarks.md`](docs/benchmarks.md); re-run with `npm run benchmark`.

| Benchmark | Result |
| --- | --- |
| 50 concurrent accepts for 2 units | `confirmed=2, waitlisted=48, overAllocation=0` in 37 ms |
| 100k donors, 5 km wave | p50 51.5 ms · p95 57.1 ms |
| 100k donors, 15 km wave | p50 177.5 ms · p95 191.2 ms |
| 100k donors, all waves (100 runs) | p50 202.7 ms · p95 312.0 ms |
| Query plan | `GEO_NEAR_2DSPHERE` on `location_2dsphere` |

## Tech stack

| Layer | Choices |
| --- | --- |
| Client | React 19, TypeScript, Vite, Tailwind CSS, React Router 7, Leaflet, Vitest |
| API | Node 20, Express, TypeScript, Zod, Mongoose, node-cron, Server-Sent Events, JWT, Pino |
| Data | MongoDB Atlas (`2dsphere` geo index, TTL collections), OpenStreetMap |
| Email | Brevo (Resend also supported) |
| Infrastructure | Vercel (client), Render (API), GitHub Actions (CI, nightly encrypted backups, a keep-alive ping) |

## Project structure

```text
rakt-setu/
├── client/                 React app
│   ├── public/facilities/  OpenStreetMap hospital tiles
│   ├── scripts/            rebuilds the hospital tiles
│   └── src/
│       ├── pages/          home, request, live dashboard, donor sign-up, demo, live data
│       ├── components/     blood drop canvas, demo story, OTP, footer, form controls
│       ├── tour/           guided site tour (steps, spotlight, runtime)
│       └── services/       typed API client, hospital search
├── server/                 Express API and scheduler
│   ├── src/
│   │   ├── services/       matching, waves, alerts, acceptance, audit, otp, email, sse, demo
│   │   ├── models/         Mongoose schemas
│   │   ├── routes/         REST routes
│   │   └── server.ts       starts the API and the wave scheduler
│   └── tests/              unit, integration, concurrency
├── scripts/                encrypted database backup
└── docs/                   benchmarks, deployment guide, images
```

## Run locally

You need Node 20+ and a MongoDB instance (a local `mongod` or a free Atlas cluster).

```bash
cd server && cp .env.example .env && npm install && npm run dev   # API on :5000 + scheduler
cd client && cp .env.example .env && npm install && npm run dev   # Vite on :5173
# No local database? `npm run dev:live` in client/ uses the deployed API instead (what you send is real)
cd server && npm run seed 5000                                     # optional: 5,000 synthetic donors
```

With the default `OTP_PROVIDER=console` and `EMAIL_PROVIDER=console`, sign-in codes and emails are printed to the API log.

Tests:

```bash
cd server && npm test                 # unit + integration (needs MongoDB)
cd server && npm run test:concurrency # 50-way accept contention
cd client && npm test
```

## Deployment

The free-tier setup is MongoDB Atlas M0, a Render web service for `server/`, and Vercel for `client/`. Step-by-step instructions, the email setup and a smoke-test checklist are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The full list of environment variables is in [`server/.env.example`](server/.env.example).

The API runs on a free Render instance that sleeps after 15 idle minutes, so the first request can take 30 to 60 seconds. The site stays usable while it starts: pages and hospital search don't need the API, and anything that does waits for it. An uptime monitor on `/health` keeps it awake; see [Keeping it awake](docs/DEPLOYMENT.md#keeping-it-awake).

## What is real and what is simulated

| Piece | Status |
| --- | --- |
| Database, matching, scheduler, accept logic, audit chain | **Real.** The demo goes through the same code. |
| Sign-in codes, donor alerts, requester updates | **Real email** through Brevo |
| Hospital lookup | **Real** OpenStreetMap data (56,980 places), shipped with the site and searched in the browser, with manual entry as a fallback |
| Donors in the hosted demo | **Simulated**, labelled in the app, never contacted, deleted after 24 hours |
| SMS and WhatsApp | Not used. Donors are alerted by email only. |

## Limitations

- The hosted site has no real donor base. The demo uses generated donors and says so on every screen.
- Phone numbers are unverified contact details, because free tiers have no SMS. The email address is the verified identity.
- Eligibility is self-declared (age 18 to 65, at least 45 kg, 90 or 120 days since the last donation). This is not a medical service. A blood bank or doctor makes the final decision.
- Real clinical use would also need a privacy review under India's DPDP Act, consent wording, and a verified SMS or WhatsApp channel.

## Credits

Inspired by the Rakt Khoj pitch concept; this is an independent implementation. Built and owned by [Sai Pranav](https://github.com/saipranav-2805), with [Claude](https://claude.com) used as an AI assistant for research, parts of the code, tests and documentation.
