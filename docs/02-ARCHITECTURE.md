# 02 — Architecture

## 1. System overview (BAYMAX v2 "Eyes" + Android + Location)
```mermaid
flowchart LR
  subgraph Phone["Android Chrome — / (primary device)"]
    O[Orb + Black Screen + WakeLock + Haptics + Earcons]
    M[Mic]
    C[Rear Camera: exact/ideal environment <=768px]
    L[GPS + deviceorientationabsolute]
  end
  subgraph Laptop["Laptop — /judge (observer only)"]
    J[Orb mirror + feed + thumbnail + alerts + location state + QR]
  end
  subgraph LK["LiveKit Cloud (AUDIO + DATA ONLY)"]
    R[(Room: bx-XXXX)]
  end
  subgraph Server["Our backend"]
    A[LiveKit Agent worker<br/>Gemini Live voice brain]
    F[FastAPI<br/>tokens, state, /ws/vision, /ws/agent, /ws/judge, /api/location/*]
    V[VisionService + GuardianLoop<br/>google-genai + safety_filter]
    LOC[LocationService + Weather<br/>Nominatim/Overpass or Google + Open-Meteo]
    D[(SQLite WAL — no images, no GPS coords)]
  end

  M -->|WebRTC audio ONLY| R
  O <-->|data channel + RPC vision.stream/location.set| R
  L -->|data channel location.fix + heading| R
  C -->|WS /ws/vision binary JPEG <=1fps| F
  F --> V
  V -->|WS /ws/agent alerts| A
  F -->|WS /ws/judge <=320px thumb + JSON| J
  J -->|LiveKit subscribe audio/data only| R
  R <--> A
  A -->|tools & /api/vision/* & /api/location/*| F
  F --> LOC
  A -->|care tools| D
  F --> D
```

## 2. Technology additions (Location, Weather & Android)
| Concern | Decision | Why | Fallback |
|---|---|---|---|
| Camera facing | `{exact: "environment"}` then `{ideal: "environment"}` | Guarantees rear wearable camera on Android Chrome without breaking laptops/single-cam phones | `{ideal: "environment"}` |
| Heading | `deviceorientationabsolute` -> `deviceorientation` + iOS permission fallback, EMA smoothed | Native true-north compass heading on Android Chrome with zero prompt | Compass/cardinal fallback if unavailable |
| Foreground guard | `visibilitychange` listener | Android browsers pause camera/mic/GPS when hidden/screen-off; stops guiding safely with spoken/vibrated notice | — |
| Reverse geocode & nearby | OpenStreetMap Nominatim + Overpass (`LOCATION_PROVIDER=osm`) | Free, no billing, honours 1 req/s, identifying `User-Agent`, 5 min cache | Optional Google Places API (New) (`LOCATION_PROVIDER=google`, `GOOGLE_MAPS_API_KEY`) |
| Weather | Open-Meteo Forecast API (`OPEN_METEO_BASE_URL`) | Free, no key, current temp/feels-like/UV + hourly rain probability, 15 min cache | Graceful provider-unavailable message |
| Location storage | RAM-only latest fix per room (`60 s` TTL, `<=50 m` accuracy threshold) | Privacy-first: zero history, zero coordinates in SQLite or logs | Say location is approximate/unavailable |

## 3. Repository layout additions
- `backend/baymax/location/`:
  - `providers.py`: OSM Nominatim + Overpass (1 req/s limiter, 5 min TTL cache, identifying User-Agent) & optional Google Places (New) provider.
  - `weather.py`: Open-Meteo client (15 min TTL cache).
  - `service.py`: RAM-only per-room location fix store (60 s TTL, >50 m accuracy caveat), relative clock/compass bearing math (`directions.py`), `where_am_i()`, `nearby()`, `suggest_for_here()` (30 min cooldown, suppressed during guide/alerts).
- `backend/baymax/api/routes_location.py`: internal `POST /api/location/fix`, `POST /api/location/where`, `POST /api/location/nearby`, `POST /api/location/suggest`, `POST /api/location/clear`.
- `web/lib/useDeviceHeading.ts`: `deviceorientationabsolute` + smoothed heading hook.
- `web/lib/useLocation.ts`: consent-gated `navigator.geolocation.watchPosition` hook.

## 4. Cloud Deployment Split (Primary: Railway + Vercel; Secondary: Render)
- **Vercel (`web/`):** Serves Next.js App Router (`/` and `/judge`) over HTTPS. When `NEXT_PUBLIC_BACKEND_URL` points to Railway, both REST (`/api/*`) and WebSockets (`/ws/vision`, `/ws/judge`) connect directly to Railway.
- **Railway (`backend/railway.json` + `backend/Dockerfile` + `backend/start_cloud.py`, Primary):** Single always-on Docker container binding FastAPI on `0.0.0.0:$PORT`, launching `baymax.agent.worker start` with `/api/health` readiness/worker reporting, and persisting SQLite to `/data/baymax.db` when a `/data` volume is attached. Exits non-zero if either child dies so Railway restarts on failure.
- **Render (`render.yaml`, Secondary):** Alternative Docker web-service blueprint running the same `backend/Dockerfile`.

## 5. Aurora UI, Alarms, Schedule & Tasks Additions
- **Design System & Aurora (`web/app/globals.css`, `web/components/AuroraGL.tsx`, `web/components/Aurora.tsx`):** Raw WebGL single fragment shader (`AuroraGL`, domain-warped fbm curtains + subtle night stars, ~50% render scale, `DPR<=1.5`, 30fps idle cap, `>24ms` progressive auto-degrade -> CSS `Aurora.tsx` fallback). Night (`#0A1020 -> #0E1C2E`) & Light (`#FAFAF8`).
- **Calendar Dock (`web/components/dock/*`):** Month calendar with dot indicators, agenda timeline + now-marker, checkable tasks, alarms, water progress; responsive across `>=1024px` (`340px` docked), `700-1023px` (`72px` rail), phone edge-handle drawer; mirrored in `/judge`.
- **Safe Web & YouTube (`backend/baymax/web/opener.py`, `youtube.py`, `web/components/WebOpenerCard.tsx`, `YouTubePlayerCard.tsx`):** Strictly server-built allowlisted URL templates (`WEB_ALLOWLIST`, rejecting IPs/shorteners/non-HTTPS/OCR links) + two-step `web.pending` tap flow; YouTube Data API v3 search (`videoEmbeddable=true`, `safeSearch=moderate`, server-side `YOUTUBE_API_KEY` on Railway only) + official YouTube IFrame Player with voice audio ducking and guide/alarm/emergency auto-pause.
- **Alarms, Schedule & Tasks (`backend/baymax/core/{alarms,schedule,tasks}.py`, unified tick in `backend/baymax/agent/reminders_loop.py`):** SQLite tables `alarms`, `schedule_items`, `tasks` (all UTC, displayed in `BAYMAX_TZ`), 5 s background loop handling due reminders, alarm ringing + repeats, and schedule pre-reminders without interrupting guide-mode caution/stop alerts.
- **Glass Bottom Sheets & Camera Tile (`web/components/GlassPanel.tsx`, `web/components/panels/*`, `web/components/CameraTile.tsx`):** Voice/auto-triggered translucent sheets (`≤ 45vh`, `ttl_s` auto-hide, tap-outside/swipe-down/voice `"close"`, mirrored on `/judge`) plus local-only `88×120 px` camera tile from the same `useFrameStream` `MediaStream`.
