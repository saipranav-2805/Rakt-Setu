# RaktSetu Performance & Concurrency Benchmarks

> All numbers below were measured directly in Docker against `raktsetu-mongo` (`mongo:7.0`, `7.0.48`) on the `raktsetu_default` bridge network using `node:20-alpine`. Zero synthetic or estimated numbers.

---

## 1. 50-Way Concurrency Showpiece (`acceptContention.test.ts`)

Fires **50 simultaneous `Promise.all` accept calls** against an active `MATCHING` request requiring `unitsNeeded = 2`, guarded by MongoDB's atomic conditional update (`unitsConfirmed: { $lt: 2 }`).

- **Command:** `MONGODB_TEST_URI="mongodb://mongo:27017/raktsetu_test" npm run test:concurrency`
- **Test File:** [`server/tests/concurrency/acceptContention.test.ts`](../server/tests/concurrency/acceptContention.test.ts)
- **Measured Output:**
  ```text
  [Concurrency Showpiece] 50 simultaneous accepts for 2 units -> confirmed=2, waitlisted=48, overAllocation=0, durationMs=37.02
  ```
- **Assertions Verified:**
  - Confirmed (`ACCEPTED`): **2**
  - Waitlisted (`WAITLISTED`): **48**
  - Over-allocation: **0 units** (`unitsConfirmed === 2`, `state === 'FULFILLED'`, `Acceptance.countDocuments === 50`)
  - Contention burst wall-clock duration: **37.02 ms** (Vitest test suite total: 140 ms test / 435 ms runner)

---

## 2. 100,000-Donor Geospatial Matching Benchmark (`benchmarkMatching.ts`)

Benchmarks the production `$geoNear` + eligibility filter + `$lookup` (`users`) + `$unwind` + `$match` (`user.status === 'active'`) aggregation pipeline from [`server/src/services/matching/candidateQuery.ts`](../server/src/services/matching/candidateQuery.ts) against **100,000 seeded donors** across 4 Indian metro hubs (`Hyderabad`, `Bengaluru`, `Delhi`, `Mumbai`, 25,000 donors per hub, `seedBatchId: 'bench-100k'`, `isSeeded: true`, `+910000...` synthetic phones).

- **Command:** `MONGODB_BENCHMARK_URI="mongodb://mongo:27017/raktsetu_benchmark" npm run benchmark`
- **Script:** [`server/src/scripts/benchmarkMatching.ts`](../server/src/scripts/benchmarkMatching.ts)
- **Dataset & Index Setup:**
  - Total documents seeded: **100,000 donors** + **100,000 users** (batches of 5,000) in **15,851.67 ms (15.85 s)**
  - Indexes synced via `Donor.syncIndexes()`, `User.syncIndexes()`, `NotificationModel.syncIndexes()`:
    `_id_`, `userId_1`, `bloodGroup_1`, `nextEligibleAt_1`, `availability_1`, `isSeeded_1`, `seedBatchId_1`, `location_2dsphere`, `bloodGroup_1_availability_1_nextEligibleAt_1`
  - Protocol: **10 warm-up queries** followed by **100 timed iterations** (25 iterations per wave radius across the 4 metro hubs, querying `O+`/`O-` compatible donors)

### Latency Results (100,000 Donors)

| Wave Radius | Iterations (`n`) | Avg Candidates Returned | Min (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **5 km** (Wave 1) | 25 | 1,380.2 | 47.39 | 51.50 | **57.11** | 62.01 | 62.01 |
| **15 km** (Wave 2) | 25 | 4,900.2 | 165.95 | 177.54 | **191.17** | 202.67 | 202.67 |
| **30 km** (Wave 3) | 25 | 8,335.0 | 282.77 | 289.39 | **314.79** | 319.81 | 319.81 |
| **50 km** (Wave 4) | 25 | 8,335.0 | 282.68 | 291.02 | **313.66** | 318.70 | 318.70 |
| **Overall** | **100** | **5,737.6** | **47.39** | **202.67** | **312.02** | **318.70** | **319.81** |

*Note: In the benchmark dataset, donors are spread within ~25 km around each of the 4 metro hubs, so all ~8,335 compatible (`O+`/`O-`) hub donors are matched by 30 km and 50 km waves; the full `$lookup` joins every matched donor against `users` without a pipeline `$limit`.*

### MongoDB `explain('executionStats')` Proof (`location_2dsphere`)

Executed directly via `Donor.collection.aggregate(pipeline).explain('executionStats')` on the Hyderabad hub:

| Query Radius | Winning Stage | Index Used | `executionTimeMillis` | `totalKeysExamined` | `totalDocsExamined` | `nReturned` (from `$geoNear`) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **15 km** | `GEO_NEAR_2DSPHERE` | `location_2dsphere` | **111 ms** | 17,322 | 31,007 | 4,844 |
| **50 km** | `GEO_NEAR_2DSPHERE` | `location_2dsphere` | **185 ms** | 26,567 | 50,000 | 8,335 |

Raw terminal output captured from `npm run benchmark`:
```text
[Benchmark] === Latency Results (100,000 Donors, $geoNear + Eligibility + $lookup) ===
  Wave Radius  5 km | n=25 | avgReturned=1380.2 | min=47.39ms | p50=51.5ms | p95=57.11ms | p99=62.01ms | max=62.01ms
  Wave Radius 15 km | n=25 | avgReturned=4900.2 | min=165.95ms | p50=177.54ms | p95=191.17ms | p99=202.67ms | max=202.67ms
  Wave Radius 30 km | n=25 | avgReturned=8335 | min=282.77ms | p50=289.39ms | p95=314.79ms | p99=319.81ms | max=319.81ms
  Wave Radius 50 km | n=25 | avgReturned=8335 | min=282.68ms | p50=291.02ms | p95=313.66ms | p99=318.7ms | max=318.7ms
  OVERALL (100 queries) | avgReturned=5737.6 | min=47.39ms | p50=202.67ms | p95=312.02ms | p99=318.7ms | max=319.81ms

[Benchmark] === MongoDB explain("executionStats") ===
  Explain (15 km, Hyderabad): stage=GEO_NEAR_2DSPHERE, indexName=location_2dsphere, executionTimeMillis=111, totalKeysExamined=17322, totalDocsExamined=31007, nReturned=4844
  Explain (50 km, Hyderabad): stage=GEO_NEAR_2DSPHERE, indexName=location_2dsphere, executionTimeMillis=185, totalKeysExamined=26567, totalDocsExamined=50000, nReturned=8335
```

---

## 3. Security Hygiene: `npm audit` & Secrets Scan

### `npm audit` Results

- **`./client`** (via `npm install --package-lock-only && npm audit --json` on `client/package.json`):
  - **Total: 0 vulnerabilities** (`info: 0`, `low: 0`, `moderate: 0`, `high: 0`, `critical: 0`)
- **`./server`** (`npm audit --json` in `server/`):
  - **Total: 6 vulnerabilities** (`info: 0`, `low: 0`, `moderate: 3`, `high: 1`, `critical: 2`):
    - `tinypool <=2.1.1` (**2 critical**, transitive devDependency of `vitest@3.0.7`; upstream fix requires breaking `vitest@4.1.12`)
    - `zod <4.6.6` (**1 high**, runtime dependency `zod@3.24.2`; upstream fix requires breaking `zod@4.6.7`)
    - `@vitest/mocker <=4.1.11` (**2 moderate**, transitive devDependency of `vitest@3.0.7`)
    - `uuid <11.1.1` (**1 moderate**, transitive dependency of `node-cron@3.0.3`; upstream fix requires breaking `node-cron@4.6.0`)

### Tracked Secrets Scan

- Tracked `.env` check (`git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example$'`): **0 tracked `.env` files** (only `.env.example`, `client/.env.example`, `server/.env.example`).
- Private key / token / hardcoded secret literal scan (`git grep` across tracked source files): **0 matches**.
