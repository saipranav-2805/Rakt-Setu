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
   | `NODE_ENV` | `production` | Enables production optimizations |
   | `PORT` | `5000` | Internal server port |
   | `MONGODB_URI` | `mongodb+srv://admin:...@cluster0.../raktsetu` | Your MongoDB Atlas connection URI from Step 1 |
   | `JWT_SECRET` | `raktsetu_super_secret_jwt_key_2026_xyz` | Random 32+ character string |
   | `DEMO_MODE` | `true` | Enables fast 6-second wave escalation demo |
   | `NOTIFICATION_PROVIDER` | `mock` | Logs WhatsApp notifications to console (change to `twilio` if using real SMS) |
   | `CLIENT_ORIGIN` | `*` | Allowed CORS origin (you can update this with your Vercel URL in Step 3) |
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

# Database (MongoDB Atlas or Local)
MONGODB_URI=mongodb+srv://<username>:<password>@cluster0.xxxxx.mongodb.net/raktsetu?retryWrites=true&w=majority

# Authentication
JWT_SECRET=raktsetu_super_secret_jwt_key_2026_xyz

# Frontend Origin for CORS
CLIENT_ORIGIN=http://localhost:3000

# Demonstration & Wave Escalation
DEMO_MODE=true

# Notification Provider (mock | twilio)
NOTIFICATION_PROVIDER=mock
```

### Frontend (`client/.env`)

```env
# URL of the deployed Express backend (no trailing slash)
VITE_API_URL=http://localhost:5000
```

---

## ✅ 5. How to Verify All Features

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
