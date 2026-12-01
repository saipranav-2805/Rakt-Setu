# 🚀 RaktSetu — Deployment & Getting Started Guide

> Complete, step-by-step guide to run RaktSetu locally and deploy it to the cloud with **zero cost ($0/month)**.

---

## 🏗️ Architecture Overview

RaktSetu is built on the modern MERN stack:

```
┌─────────────────────────────────┐        REST / SSE (Axios)        ┌──────────────────────────────────┐
│   React 19 + Vite Frontend      │ ───────────────────────────────► │    Express REST API Backend      │
│   (Tailwind CSS, Framer Motion) │                                  │    (Node.js 20, TypeScript)      │
│   Hosted on: Vercel             │ ◄─────────────────────────────── │    Hosted on: Render.com         │
└─────────────────────────────────┘        Real-time Updates         └─────────────────┬────────────────┘
                                                                                       │
                                                                                       │ Mongoose ODM
                                                                                       ▼
                                                                     ┌──────────────────────────────────┐
                                                                     │     MongoDB Atlas (Cloud M0)     │
                                                                     │     2dsphere Geospatial Index    │
                                                                     └──────────────────────────────────┘
```

- **Frontend:** React 19, Vite, Tailwind CSS, Axios, Framer Motion, Lucide Icons, Leaflet Maps
- **Backend:** Node.js (v18+), Express, Mongoose, JWT, bcryptjs, node-cron (in-memory wave escalation)
- **Database:** MongoDB (2dsphere geospatial indexing for geographic donor search)

---

## 💻 1. Local Development (Dual-Terminal Setup)

You can run the entire platform locally in 2 terminal windows without any external dependencies besides MongoDB.

### Prerequisites
- **Node.js**: v18.0.0 or higher (`node -v`)
- **MongoDB**: Running locally or via Docker (`mongod` or `docker compose up mongo -d`)

### Terminal 1: Backend API

```bash
# 1. Navigate to the server folder
cd server

# 2. Install dependencies
npm install

# 3. Create .env file (if not present)
cp .env.example .env

# 4. Start backend in development mode (with hot-reload)
npm run dev
```

> **API will start on:** `http://localhost:5000`  
> **Health Check:** `http://localhost:5000/health`

### Terminal 2: Frontend Web Client

```bash
# 1. Open a new terminal and navigate to client
cd client

# 2. Install dependencies
npm install

# 3. Create .env file (if not present)
cp .env.example .env

# 4. Start frontend Vite dev server
npm run dev
```

> **Frontend will be live at:** `http://localhost:5173` (or `http://localhost:3000`)

---

## 🌐 2. Free Cloud Deployment (3 Simple Steps)

Deploy the complete application to production using **100% free tiers** of MongoDB Atlas, Render, and Vercel.

```
Step 1: MongoDB Atlas  ───►  Step 2: Render.com (API)  ───►  Step 3: Vercel (Frontend)
   (Free M0 Cluster)              (Free Web Service)             (Free Edge Hosting)
```

---

### Step 1: Create Free MongoDB Atlas Database (2 minutes)

1. Go to [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) and sign up / log in.
2. Click **"Create a Database"** and select **M0 (Free)**:
   - Provider: **AWS**
   - Region: Choose the one closest to you (e.g. `ap-south-1 Mumbai` or `us-east-1`).
   - Cluster Name: `Cluster0` (default is fine).
   - Click **"Create"**.
3. **Set up Database Security**:
   - **Username & Password**: Enter `admin` and generate a secure password. Click **"Create Database User"** (remember or copy this password).
   - **Where will you connect from?**: Select **"My Local Environment"** or **"Cloud Environment"**.
   - **IP Access List**: Add `0.0.0.0/0` (Allow access from anywhere so Render can connect). Click **"Add Entry"**.
   - Click **"Finish and Close"**.
4. **Get your Connection String**:
   - Click **"Connect"** on your cluster.
   - Choose **"Drivers"** (Node.js).
   - Copy the connection string. It looks like:
     ```
     mongodb+srv://admin:<password>@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
     ```
   - Replace `<password>` with your database user password and append `/raktsetu` before the `?`:
     ```
     mongodb+srv://admin:MyPassword123@cluster0.xxxxx.mongodb.net/raktsetu?retryWrites=true&w=majority
     ```

---

### Step 2: Deploy Backend API to Render.com (3 minutes)

1. Push your project to your GitHub repository:
   ```bash
   git add .
   git commit -m "feat: ready for cloud deployment"
   git push origin main
   ```
2. Go to [Render.com](https://render.com) and sign in with GitHub.
3. On the Dashboard, click **"New +"** ➔ **"Web Service"**.
4. Select **"Build and deploy from a Git repository"** and choose your `RaktSetu` repository.
5. Configure the service settings:
   - **Name**: `raktsetu-api` (or any name you like)
   - **Region**: Choose the region closest to your MongoDB Atlas cluster (e.g., Singapore, Frankfurt, Oregon)
   - **Branch**: `main`
   - **Root Directory**: `server`
   - **Runtime**: `Node`
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm run start`
   - **Instance Type**: **Free**
6. Scroll down to **Environment Variables** and add:
   | Key | Value | Note |
   |---|---|---|
   | `NODE_ENV` | `production` | Enables production security checks & optimizations |
   | `PORT` | `5000` | Internal server port |
   | `MONGODB_URI` | `mongodb+srv://admin:...@cluster0.../raktsetu` | Your MongoDB Atlas connection URI from Step 1 |
   | `OTP_HMAC_SECRET` | `<32+ char random hex>` | Required in production (`openssl rand -hex 32`) |
   | `JWT_ACCESS_SECRET` | `<32+ char random hex>` | Required in production (`openssl rand -hex 32`) |
   | `JWT_REFRESH_SECRET` | `<32+ char random hex>` | Required in production (`openssl rand -hex 32`) |
   | `CLIENT_ORIGIN` | `https://raktsetu.vercel.app` | Required in production; exact Vercel frontend origin (comma-separated if multiple) |
   | `OTP_PROVIDER` | `twilio_whatsapp` | `'twilio_whatsapp' \| 'meta_cloud' \| 'demo'` (`console` is rejected in production) |
   | `OTP_TTL_SECONDS` | `300` | OTP expiry in seconds (default 5 minutes) |
   | `TWILIO_ACCOUNT_SID` | `AC...` | Required when `OTP_PROVIDER=twilio_whatsapp` |
   | `TWILIO_AUTH_TOKEN` | `...` | Required when `OTP_PROVIDER=twilio_whatsapp` |
   | `TWILIO_WHATSAPP_FROM` | `whatsapp:+14155238886` | Twilio WhatsApp Sandbox sender |
   | `TWILIO_SANDBOX_JOIN_CODE` | `your-join-keyword` | Displayed in the UI sandbox join card (`join <keyword>`) |
   | `TWILIO_OTP_CONTENT_SID` | `HX...` | Optional Content API template SID for outside-24h delivery |
   | `ADMIN_PHONES` | `+919876543210` | Optional comma-separated E.164 phone allowlist for admin access |
   | `DEMO_MODE` | `false` | Set `true` only if enabling isolated demo sessions & accelerated waves |
   | `NOTIFICATION_PROVIDER` | `mock` | Donor alert provider (`mock` \| `twilio` \| `whatsapp_cloud` \| `sms`) |
7. Click **"Deploy Web Service"**.
8. Once deployment finishes (usually ~2 minutes), copy your Render service URL:
   > Example: `https://raktsetu-api.onrender.com`
   > Test it in your browser: `https://raktsetu-api.onrender.com/health` (should return `{"status":"ok"}`).

---

### Step 3: Deploy Frontend Web Client to Vercel (2 minutes)

1. Go to [Vercel](https://vercel.com) and log in with GitHub.
2. Click **"Add New..."** ➔ **"Project"**.
3. Import your `RaktSetu` GitHub repository.
4. Configure the project:
   - **Framework Preset**: `Vite` (automatically detected)
   - **Root Directory**: Click "Edit" and select `client`
   - **Build and Output Settings**: Defaults are correct (`npm run build` ➔ `dist`)
5. Under **Environment Variables**, add:
   | Key | Value |
   |---|---|
   | `VITE_API_URL` | `https://raktsetu-api.onrender.com` *(Your Render API URL from Step 2, no trailing slash)* |
6. Click **"Deploy"**.
7. In ~30 seconds, your site is live! You will receive a URL like:
   > `https://raktsetu.vercel.app`
8. *(Optional Best Practice)*: Go back to Render.com ➔ `raktsetu-api` ➔ **Environment**, edit `CLIENT_ORIGIN` to your exact Vercel URL (`https://raktsetu.vercel.app`), and save.

---

## 🐳 3. Alternative: Single-Command Docker Run

If you have Docker Desktop or want to run on a Linux VPS (DigitalOcean / AWS EC2 / Hetzner):

```bash
# Start all 3 services (MongoDB, Express API, React Client)
docker compose up -d --build

# View container status
docker compose ps

# View live backend logs
docker compose logs -f server

# Stop all services
docker compose down
```

| Service | Port | Description |
|---|---|---|
| **Frontend** | `http://localhost:3000` | React 19 Client served via Nginx |
| **Backend API** | `http://localhost:5001` | Express REST API & SSE Server |
| **MongoDB** | `localhost:27017` | MongoDB 7.0 database with data persistence |

---

## 📋 4. Environment Variables Reference

### Backend (`server/.env`)

```env
# Server Configuration
PORT=5000
NODE_ENV=production

# Database (MongoDB Atlas or Local — zero Redis/BullMQ required)
MONGODB_URI=mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/raktsetu?retryWrites=true&w=majority

# Cryptographic Secrets (REQUIRED in production, >= 32 chars; auto-generated in dev/test if empty)
OTP_HMAC_SECRET=<replace_with_openssl_rand_hex_32>
JWT_ACCESS_SECRET=<replace_with_openssl_rand_hex_32>
JWT_REFRESH_SECRET=<replace_with_openssl_rand_hex_32>
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
ADMIN_PHONES=+919876543210

# Frontend Origin(s) for CORS (REQUIRED in production, comma-separated)
CLIENT_ORIGIN=https://raktsetu.vercel.app
APP_BASE_URL=https://raktsetu.vercel.app

# OTP Delivery Channel ('twilio_whatsapp' | 'meta_cloud' | 'console' | 'demo')
# Defaults to 'console' in dev/test, 'twilio_whatsapp' in production. 'console' is forbidden in production.
OTP_PROVIDER=twilio_whatsapp
OTP_TTL_SECONDS=300

# Twilio WhatsApp Sandbox
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_WHATSAPP_FROM=whatsapp:+14155238886
TWILIO_SANDBOX_JOIN_CODE=
TWILIO_OTP_CONTENT_SID=
TWILIO_SMS_NUMBER=

# Meta WhatsApp Business Cloud API (Optional — only used when OTP_PROVIDER=meta_cloud)
WHATSAPP_CLOUD_API_URL=https://graph.facebook.com/v20.0
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_OTP_TEMPLATE_NAME=otp_verification
WHATSAPP_WEBHOOK_VERIFY_TOKEN=raktsetu_webhook_verify_token
WHATSAPP_APP_SECRET=

# Demonstration & Wave Escalation
DEMO_MODE=false
FAST_FORWARD_WAVE_SECONDS=6

# Donor Alert Notification Provider ('mock' | 'twilio' | 'whatsapp_cloud' | 'sms')
NOTIFICATION_PROVIDER=mock
```

### Frontend (`client/.env`)

```env
# URL of the deployed Express backend (no trailing slash)
VITE_API_URL=http://localhost:5000
```

---

## 📱 5. Twilio WhatsApp Sandbox Setup & Rules

RaktSetu uses the **Twilio WhatsApp Sandbox** by default in production (`OTP_PROVIDER=twilio_whatsapp`) so real 6-digit OTPs can be delivered over WhatsApp without a paid Meta Business verification or credit card.

### Official Twilio WhatsApp Sandbox Rules

1. **Sandbox Number & Opt-In Requirement:**
   - The shared Twilio WhatsApp Sandbox number is **`+1 415 523 8886`** (`whatsapp:+14155238886`).
   - Every recipient must first send **`join <sandbox-keyword>`** from WhatsApp to `+1 415 523 8886` before Twilio will deliver any outbound message to them.
2. **24-Hour Customer Service Window:**
   - Sending `join <sandbox-keyword>` (or any inbound WhatsApp message) opens a **24-hour customer service window**.
   - Within 24 hours, RaktSetu can send a free-form OTP body (`Body`).
   - Outside 24 hours, free-form messages fail with **Twilio Error `63016`**. To deliver OTPs outside the 24-hour window, either configure a pre-approved template via Twilio Content API (`TWILIO_OTP_CONTENT_SID` + `ContentVariables`) or ask the user to send an inbound message to reopen the window.
3. **72-Hour Sandbox Session Expiry:**
   - A Twilio WhatsApp Sandbox session **expires after 72 hours (3 days)**, after which the recipient must re-send `join <sandbox-keyword>` to `+1 415 523 8886`.
   - Attempting to message a recipient who has never joined or whose 72-hour sandbox session expired fails with **Twilio Error `63015`** (mapped by RaktSetu to `SANDBOX_NOT_JOINED` with a one-click `wa.me` join prompt).
4. **Sandbox Rate Limit:**
   - The shared sandbox number enforces a rate limit of **1 outbound message every 3 seconds**.

### Setup Steps

1. Create a free Twilio account (no credit card required for trial) and open **Messaging ➔ Try it out ➔ Send a WhatsApp message**.
2. Copy your **Account SID**, **Auth Token**, and the **sandbox join keyword** (shown as `join <two-words>`).
3. Set `OTP_PROVIDER=twilio_whatsapp`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`, and `TWILIO_SANDBOX_JOIN_CODE=<two-words>`.
4. *(Optional)* To send OTPs outside the 24-hour window, create an Authentication/Utility template in **Twilio Content Template Builder** with variable `{{1}}` for the OTP code and set `TWILIO_OTP_CONTENT_SID=HX...`.
5. *(Optional Alternative)* To use Meta's WhatsApp Business Cloud API test number instead, set `OTP_PROVIDER=meta_cloud`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, and `WHATSAPP_OTP_TEMPLATE_NAME` (default `otp_verification`).

---

## ✅ 6. How to Verify All Features

Once deployed, follow these steps to verify all core platform features:

1. **Verify Health**:
   - Open `https://<your-api-url>/health` in your browser.
   - Expected response: `{"status":"ok","timestamp":"..."}`
2. **Create an Emergency Request**:
   - Navigate to the frontend homepage.
   - Click **"Raise Emergency Request"**.
   - Select patient blood group (e.g. `O-` or `A+`), required units (`2`), and select hospital location.
   - Submit the form. You will be redirected to the **Live Dashboard** (`/r/:code`).
3. **Observe Automated 4-Wave Escalation**:
   - In Demo Mode (`DEMO_MODE=true`), wave radii automatically expand every 6 seconds:
     - **Wave 1:** 0–5 km radius
     - **Wave 2:** 5–15 km radius
     - **Wave 3:** 15–30 km radius
     - **Wave 4:** 30–50 km radius
   - Donor responses will simulate and appear live on the dashboard with verified status.
4. **Register as a Donor**:
   - Click **"Become a Donor"** in the navigation header.
   - Complete the onboarding form: Age (18–65), Weight ($\ge$45kg), Blood Group, Location, and consent to DPDP Act 2023.
   - Verification badge and donor registration will be confirmed.
5. **Access Platform Admin**:
   - Click **"Admin"** in the header (`/admin`).
   - Monitor real-time active requests, donor counts, system health, and inspect the tamper-evident SHA-256 audit log.
