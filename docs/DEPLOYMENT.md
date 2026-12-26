# Running and deploying RaktSetu

RaktSetu runs on three free tiers: MongoDB Atlas M0 for the database, a Render web service for the API, and Vercel for the React client. Nothing else is needed. There is no Redis or job queue, because the wave schedule lives in MongoDB (see [Engineering decisions](../README.md#engineering-decisions)).

## Run locally

You need Node 20+ and a MongoDB instance (a local `mongod` or a free Atlas cluster).

```bash
# API on http://localhost:5000
cd server
cp .env.example .env        # point MONGODB_URI at your database
npm install
npm run dev

# Client on http://localhost:5173 (second terminal)
cd client
cp .env.example .env
npm install
npm run dev
```

With the defaults `OTP_PROVIDER=console` and `EMAIL_PROVIDER=console`, sign-in codes and emails are printed to the API log instead of being sent.

Optional: `cd server && npm run seed 5000` adds 5,000 synthetic donors (`isSeeded: true`, never contacted).

## Deploy

### 1. MongoDB Atlas

1. Create a free **M0** cluster in the region closest to your Render service (for example Mumbai or Singapore).
2. Under **Database Access**, add a user with read and write access.
3. Under **Network Access**, allow `0.0.0.0/0`, because Render's outbound addresses change.
4. Copy the Node.js connection string and add the database name, for example `.../raktsetu?retryWrites=true&w=majority`.

### 2. API on Render

Create a **Web Service** from the repository with these settings:

| Setting | Value |
| --- | --- |
| Root directory | `server` |
| Runtime | Node |
| Build command | `npm install && npm run build` |
| Start command | `npm run start` |
| Health check path | `/health` |
| Instance type | Free |

TypeScript and the `@types/*` packages are regular dependencies on purpose: Render sets `NODE_ENV=production`, which makes npm skip dev dependencies during the build.

Set the environment variables from the table below. In production the server refuses to start if a secret is shorter than 32 characters, if `OTP_PROVIDER=console`, or if email is selected without a provider key and sender. Generate secrets with `openssl rand -hex 32`.

The wave scheduler runs inside the API process. On every start it calls `reconcileActiveRequests()`, which expires overdue requests and schedules the next pending wave, so a sleeping free instance loses nothing.

### 3. Client on Vercel

Import the repository with **Root directory** `client` and the **Vite** preset. Set `VITE_API_URL` to the Render URL without a trailing slash. `client/vercel.json` rewrites page paths to `index.html`, so links such as `/r/RS-XXXXXX` work on reload. Built files in `/assets` have a content hash in their name and are cached for a year; a missing one returns 404 instead of `index.html`, and the page then reloads once to pick up the new version.

Then set `CORS_ORIGIN` and `APP_BASE_URL` on Render to the Vercel URL.

### 4. Email

Login codes, donor alerts and requester updates are sent by email through [Brevo](https://www.brevo.com). Brevo's free plan needs one verified sender address and no domain. Resend is also supported but needs a verified domain. There is no SMS or WhatsApp sender, so phone numbers are stored as contact details only and the email address is the verified identity.

### Keeping it awake

A free Render instance sleeps after 15 idle minutes and takes 30 to 60 seconds to wake. The site stays usable meanwhile: it polls `/health` quietly, shows a small note only when someone is waiting for the server, and holds requests that need the server until it answers. To stop it sleeping, point a free uptime monitor (for example UptimeRobot) at `/health` every 5 minutes. [`keepalive.yml`](../.github/workflows/keepalive.yml) pings `/health` too once the `API_URL` repository variable is set, but GitHub often runs schedules hours late, so don't rely on it alone. The pings matter so open requests keep escalating on time.

### Backups

[`backup.yml`](../.github/workflows/backup.yml) dumps the database every night at about 02:00 India time, encrypts it with AES-256, restores it into a throwaway database to prove it works, and keeps the file for 30 days under the workflow run's **Artifacts**. Sign-in codes, sessions and rate limits are left out.

Add two repository secrets under **Settings -> Secrets and variables -> Actions**, then start the workflow once by hand from the **Actions** tab:

| Secret | Value |
| --- | --- |
| `BACKUP_MONGODB_URI` | Atlas connection string with the database name in it. Use a separate database user with read-only access. |
| `BACKUP_PASSPHRASE` | At least 20 characters, for example from `openssl rand -hex 32` |

Keep a copy of the passphrase somewhere other than GitHub: secrets can't be read back, and a backup can't be opened without it. The run fails until both secrets exist. GitHub also pauses schedules after 60 days without repository activity.

To restore (needs `gpg` and the [MongoDB Database Tools](https://www.mongodb.com/docs/database-tools/)):

```bash
gpg --decrypt raktsetu-backup.archive.gz.gpg | mongorestore --uri "<connection string>" --archive --gzip
```

Documents that already exist are left alone. Add `--drop` to replace the current collections with the backup.

### Logs and response times

The API writes one JSON object per line. Each request is logged with its route, status and duration, but not its URL, because URLs carry donors' signed reply links. Every 15 minutes, and at shutdown, a `response times` line lists the count, errors, p50, p95 and maximum per route, slowest first. Search for `response times` in Render's logs to see it.

## Environment variables

### Client (Vercel)

| Variable | Purpose |
| --- | --- |
| `VITE_API_URL` | API origin, for example `https://your-api.onrender.com` |

### API (Render)

| Variable | Required in production | Purpose |
| --- | --- | --- |
| `NODE_ENV` | Yes | `production` turns on strict validation and secure cookies |
| `MONGODB_URI` | Yes | Atlas connection string |
| `CORS_ORIGIN` | Yes | Allowed client origins, comma-separated (`CLIENT_ORIGIN` is accepted as an older name) |
| `CORS_ORIGIN_PREVIEW_REGEX` | No | Regex for Vercel preview URLs, for example `^https://raktsetu-.*\.vercel\.app$` |
| `APP_BASE_URL` | Yes | Client URL used in email links |
| `COOKIE_SAME_SITE` | No | Defaults to `none` in production, which the cross-site refresh cookie needs |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET` | Yes | At least 32 characters each |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN` | No | Default `15m` and `7d` |
| `OTP_PROVIDER` | Yes | `email` in production; `console` for local use; `demo` shows the code on screen |
| `OTP_TTL_SECONDS` | No | Code lifetime, default 300 |
| `EMAIL_PROVIDER` | With `OTP_PROVIDER=email` | `brevo`, `resend` or `console` |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | With email | Verified sender address and display name |
| `BREVO_API_KEY` or `RESEND_API_KEY` | With the matching provider | Email API key |
| `NOTIFY_PROVIDER` | No | Donor alert channel for simulated donors; only `mock` exists |
| `ALLOW_REAL_SEND_TO_SEEDED` | No | Keep `false`: synthetic donors are never contacted |
| `LOG_LEVEL` | No | `debug`, `info` (default), `warn` or `error` |
| `DEMO_ENABLED` | No | `true` turns on the guided demo |
| `DEMO_WAVE_SECONDS` | No | Seconds between waves in a demo run, default 6 |
| `DEMO_MAX_CONCURRENT_SCENARIOS` | No | Limit on simultaneous demo runs, default 10 |

## Checks after a deploy

1. `GET https://your-api.onrender.com/health` returns `200` with `"mongo":"connected"`.
2. Opening the site after the API has slept shows the page straight away. A small "starting up" note appears only after something that needs the API, such as the demo, and clears by itself.
3. Signing in sends a six-digit code by email, and the session survives a page reload (`POST /api/v1/auth/refresh` returns `200`).
4. A new request redirects to `/r/RS-XXXXXX`, and the live page updates without a reload.
5. "Hospitals near me" lists nearby hospitals straight away. The list comes from `client/public/facilities`, so it works even while the API is waking.

## Refreshing the hospital data

The hospital and blood bank list is an OpenStreetMap snapshot stored as small tiles in `client/public/facilities`. To rebuild it:

```bash
cd client
node scripts/build-facilities.mjs
```

The script downloads every hospital and blood bank in India from the Overpass API and rewrites the tiles. Data © OpenStreetMap contributors, ODbL.
