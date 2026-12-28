# SOLARIS GP — 3D Racing & Online Multiplayer

A 3D arcade circuit & stunt racing game built with Three.js + Vite, complete with local split-screen, dynamic weather/time-of-day, custom liveries, asymmetric crash physics & repair bays, **live WebSocket multiplayer**, and a **REST global leaderboard API**.

## Run Locally
```bash
npm install
# 1. Start multiplayer WebSocket + leaderboard server (port 8080)
npm run server
# 2. In another terminal, start the frontend
npm run dev
```
Open `http://localhost:5173/` and switch to the **ONLINE** tab to create/join a 4-letter room code or view the global leaderboard.

## Deploy Publicly

### Frontend (choose one — all serve `dist/`)
- **Vercel**: Connect the GitHub repo (auto-uses `vercel.json`), or run `npx vercel --prod`. Set `VITE_WS_URL=wss://<your-server-host>`.
- **Netlify**: Connect repo (auto-uses `netlify.toml`) and set `VITE_WS_URL`.
- **Cloudflare Pages**: Build command `npm run build`, output directory `dist`, env var `VITE_WS_URL`.
- **GitHub Pages**: Push to `main` (uses `.github/workflows/deploy-pages.yml`). Optionally set repo variable `VITE_WS_URL`.

### Multiplayer & Leaderboard Server (`server/index.js`)
- **Render**: Create a Blueprint or Web Service using `render.yaml` (`startCommand: npm run server`, health check `/api/health`).
- **Railway / Fly.io**: Deploy the repo with `npm run server` on `PORT` (defaults to `8080`).
- Copy the deployed `wss://...` URL into `VITE_WS_URL` on your frontend host.

## Build an Android `.apk` (No Android Studio Needed!)
This repo includes **Capacitor** (`android/`, locked to landscape fullscreen) and a cloud builder at `.github/workflows/build-android-apk.yml`:
1. Push this project to a GitHub repository (`main` branch).
2. *(Optional for Online Multiplayer)*: Deploy `server/index.js` on Render/Railway, then add repo variable `VITE_WS_URL=wss://<your-server-host>` in **Settings → Secrets and variables → Actions → Variables**.
3. Open the **Actions** tab → **Build Android APK** → download **`solaris-gp-debug-apk`** (`app-debug.apk`) and send it to your friend to install!

To build locally later (if you install Android Studio):
```bash
npm run cap:sync
cd android && ./gradlew assembleDebug
```
(APK output: `android/app/build/outputs/apk/debug/app-debug.apk`)

## Endpoints
- `GET /api/health` — server status, active room count, uptime
- `GET /api/rooms` — open joinable lobbies
- `GET /api/leaderboard?track=coastal` — top 20 fastest laps
- `POST /api/leaderboard` — submit `{ track, name, carId, timeSec }`
