<div align="center">

# RaktSetu

### When a patient needs blood, ask the nearest eligible donors first, and stop at exactly enough.

[**▶ Try the live demo**](https://raktsetu-pranav.vercel.app) · [See the results](#results) · [How it works](#how-it-works) · [Hard problems](#the-hard-problems) · [Run it](#run-it-locally)

[![CI](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml/badge.svg)](https://github.com/saipranav-2805/Rakt-Setu/actions/workflows/ci.yml)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Node 20](https://img.shields.io/badge/Node-20-5FA04E?logo=nodedotjs&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-geospatial-47A248?logo=mongodb&logoColor=white)

<img src="docs/images/demo.gif" alt="The demo: the search circle grows from 5 to 15 km, five donors accept, two are confirmed, and the family sees only their numbers" width="880">

<sub>The live demo runs a real request through the deployed server. The donors are made up, and nobody is contacted.</sub>

</div>

## In short

In India, a family that needs blood urgently often forwards messages through WhatsApp groups and phones strangers one by one. Nobody knows who has already been asked, and a donor's number travels far beyond the family.

**RaktSetu** (रक्तसेतु, "blood bridge") replaces that with one request. It emails the nearest eligible donors, widens the search until enough say yes, confirms exactly that many, and shares a donor's number only with that family.

It is a full-stack portfolio project, designed, built and deployed by [Sai Pranav](https://github.com/saipranav-2805).

**See it in a minute:** open the [live site](https://raktsetu-pranav.vercel.app), press **Run the live demo**, then click through the 8 steps. **See how it works underneath** shows the map, the donor ranking and the log behind that run. The server is on a free plan, so the first start after a quiet spell can take up to a minute.

## Results

| What was tested | Result | Evidence |
| --- | --- | --- |
| 50 donors accept 2 places at the same moment | **2 confirmed, 48 on standby, 0 too many**, in 37 ms | [Test](server/tests/concurrency/acceptContention.test.ts) |
| Finding donors within 5 km among 100,000 | **57 ms** for 95% of searches | [Benchmarks](docs/benchmarks.md) |
| The widest search, 50 km among 100,000 donors | **314 ms** for 95% of searches | [Benchmarks](docs/benchmarks.md) |
| Server restarts in the middle of a request | The search **carries on** where it stopped, with no Redis or job queue | [Test](server/tests/integration/restartReconciliation.test.ts) |
| Someone edits an old log entry | The change is **detected** | [Test](server/tests/unit/hashChain.test.ts) |

The speed figures come from a local MongoDB 7, not the free hosted plan. **172 automated tests** (126 server, 46 client) run on every pull request, along with type checks, a dependency audit, a secrets scan and a backup-and-restore check.

## How it works

1. **Ask.** The family gives the blood group, the units needed and the hospital, then confirms with a code sent by email.
2. **Search.** Eligible donors within **5 km** get an email. If there aren't enough replies, the circle grows to **15, 30 and 50 km**, every 10 to 15 minutes for a critical request.
3. **Confirm.** Donors accept with one tap. Exactly as many as needed are confirmed, and the rest go on standby.
4. **Connect.** The family sees the phone numbers of confirmed donors only.

<table>
  <tr>
    <td width="50%"><img src="docs/images/home.png" alt="Home page with the live demo button and a particle blood drop"><br><sub><b>Home.</b> What it does, with a demo one click away.</sub></td>
    <td width="50%"><img src="docs/images/request.png" alt="Request form with blood group compatibility"><br><sub><b>Request.</b> Shows which donor groups can give, then lists nearby hospitals.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/live-data.png" alt="Live database view with counts and recent requests"><br><sub><b>Live data.</b> A read-only view of the real database, with no personal details.</sub></td>
    <td width="50%"><img src="docs/images/tour.png" alt="Guided tour highlighting the matching map"><br><sub><b>Tour.</b> Six short steps around the site.</sub></td>
  </tr>
</table>

<div align="center">
<img src="docs/images/mobile.png" alt="Home page, demo and donor sign-up on a phone" width="760">
<br><sub>Built for phones too.</sub>
</div>

## The hard problems

Open any of these for the approach, the code and the tests.

<details>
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

Now a build script downloads every hospital and blood bank in India from OpenStreetMap once and writes them as 323 one-degree tiles (each under 50 KB compressed). The browser loads the one to four tiles around the person from the CDN, measures distances itself, and widens from 10 km to 25 km in smaller towns.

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

<details>
<summary><b>Request states</b></summary>

<br>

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
</details>

## Tech stack

| Layer | Choices |
| --- | --- |
| Client | React 19, TypeScript, Vite, Tailwind CSS, React Router 7, Leaflet |
| API | Node 20, Express, TypeScript, Zod, Mongoose, node-cron, Server-Sent Events, JWT, Pino |
| Data | MongoDB Atlas (geospatial index, self-expiring collections), OpenStreetMap |
| Email | Brevo (Resend also supported) |
| Testing | Vitest, Supertest, Testing Library |
| Hosting and CI | Vercel (client), Render (API), GitHub Actions (tests, nightly encrypted backups) |

<details>
<summary><b>Project structure</b></summary>

<br>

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
</details>

## Run it locally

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

To put it online, follow [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). It covers the three free services, email, backups and every environment variable.

## What is real, and what isn't

| Part | Status |
| --- | --- |
| Matching, the widening search, confirming donors, the log | **Real.** The demo uses the same code and database. |
| Sign-in codes and donor alerts | **Real email**, sent through Brevo |
| Hospitals and blood banks | **Real.** 56,980 places from OpenStreetMap |
| Donors in the demo | **Made up**, labelled as simulated, never contacted. Each run's records are deleted after 24 hours. |

**Limits.** The site has no real donor base. Phone numbers aren't verified, because there is no SMS; the email address is. Donors declare their own eligibility, so a blood bank or doctor always makes the final decision. Real clinical use would also need a privacy review under India's DPDP Act.

## Credits

Inspired by the Rakt Khoj pitch concept; this is an independent implementation. Built and owned by [Sai Pranav](https://github.com/saipranav-2805), with [Claude](https://claude.com) used as an AI assistant for research, parts of the code, tests and documentation. Hospital data © OpenStreetMap contributors, ODbL.
