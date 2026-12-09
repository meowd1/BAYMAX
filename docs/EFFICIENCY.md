# Efficiency & Performance Report

**Measured date:** `2026-12-09`  
**Environment:** Windows 11 (Python `3.11.9`, Next.js `16.5.1` Turbopack, Node `v22.14.0`).  
**Reproduce backend benchmark:** `.\backend\.venv\Scripts\python.exe .\scripts\measure_efficiency.py`  
**Reproduce bundle build:** `cd web && npm run build`

---

## 1. Summary of Observed Measurements

| Subsystem / Metric | Measured Result | Method & Scope |
|---|---|---|
| **`768x576` JPEG Frame (`q=70`)** | `14,944` bytes (`14.6 KB`) | Synthetic scene encoded at client max side `768 px`, quality `0.7` (`useFrameStream.ts` target) |
| **`<=320 px` Judge Thumbnail (`q=65`)** | `3,292` bytes (`3.2 KB`), `3.62 ms` encode | `resize_thumbnail_b64()` in `backend/baymax/vision/service.py` |
| **`safety_filter` Regex Pass (1,000 samples)** | `mean = 0.0225 ms`, `p50 = 0.0315 ms`, `p95 = 0.0373 ms` | `sanitize_vision_text()` across EN & Hindi/Hinglish strings |
| **Backend Process RSS (Idle -> App Ready -> +100 req)** | `89.42 MB` -> `91.16 MB` -> **`93.62 MB`** (`+2.46 MB`) | Win32 `K32GetProcessMemoryInfo` (`WorkingSetSize`) around `create_app()` + 50 `/api/state/today` + 50 `/api/vision/frame` |
| **`GET /api/state/today` (ASGI `TestClient`, n=50)** | `p50 = 22.20 ms`, `p95 = 25.69 ms` | SQLite WAL multi-table hydration (`water`, `reminders`, `alarms`, `schedule`, `tasks`, `memories`, `moods`) |
| **`POST /api/vision/frame` (ASGI `TestClient`, n=50)** | `p50 = 1.82 ms`, `p95 = 2.34 ms` | Base64 decode + blake2b hash + RAM overwrite (no disk write) |
| **Web Production Static Assets (`.next/static`)** | `1,499,620` bytes (`1,464.5 KB`, `18` files total); `557,672` B (`544.6 KB`) root shared JS (`6` manifest chunks) | `npm run build` (`next build`, Next.js `16.5.1` Turbopack); static pages `/`, `/_not-found`, `/judge` |
| **External Vision API Timings (Previously Recorded)** | `gemini-3.5-flash-lite ~1.5 s`; `gemini-3.6-flash ~3.7 s` (Overpass `.fr` fallback `1.28 s` IPv4) | Live single-run timings documented in `docs/06-BUILD-PLAN.md` and `docs/08-VISION-AND-QUOTAS.md` |

*Note: Real end-to-end voice Time-To-First-Audio (TTFA) and physical Android mid-range `AuroraGL` FPS cannot be synthesized offline; `latency.metric` events record live TTFA during sessions, and phone FPS requires on-device Chrome DevTools testing.*

---

## 2. Vision, Bandwidth & Token Cost Caps

| Guardrail | Configured Default | Where Enforced |
|---|---|---|
| **Client Frame Scale & Quality** | Longest side `<= 768 px`, JPEG `0.7` | `web/lib/useFrameStream.ts` (`MAX_LONGEST_SIDE = 768`, `JPEG_QUALITY = 0.7`) |
| **Downscaled Motion Diff Skip** | `32x32` luma grid, delta `< 4.5` skipped (up to `2400 ms` TTL heartbeat) | `web/lib/useFrameStream.ts` (`DIFF_SIZE`, `DIFF_THRESHOLD`, `HEARTBEAT_MS`) |
| **Frame Cadence & Hash Dedupe** | Default `VISION_MAX_FPS = 1.0`, `VISION_ANALYSIS_MIN_INTERVAL_MS = 1500` ms, unchanged `frame_hash` skipped in `GuardianManager` | `backend/baymax/vision/guardian.py`, `service.py` |
| **Global RPM Cap & 429 Cooldown** | `VISION_RPM_CAP = 12` req/min; `120 s` per-model cooldown cascading across `GEMINI_VISION_FALLBACK_MODEL`; `15 s` HTTP timeout (`attempts=1`) | `backend/baymax/vision/service.py` |
| **RAM Frame Eviction** | `VISION_FRAME_TTL_S = 3.0 s`; stores **only** `LatestFrame` per room (zero history, zero disk I/O) | `backend/baymax/vision/service.py` |

---

## 3. Caching, Database & Non-Blocking Concurrency

- **Reverse Geocode & Overpass Cache (`providers.py`):** Coordinates rounded to `3` decimal places (~`110 m`), cached in RAM for **`5 minutes`** (`300 s`), guarded by a **`1 req/s`** Nominatim async lock and `asyncio.Semaphore(2)` for Overpass (plus IPv4 `socket.AF_INET` sockets to avoid IPv6 stalls).
- **Open-Meteo Weather Cache (`weather.py`):** Coordinates rounded to `2` decimal places (~`1.1 km`), cached **`15 minutes`** (`900 s`) in RAM.
- **YouTube Search Cache (`youtube.py`):** Query strings cached **`10 minutes`** (`600 s`) in RAM (`maxResults <= 3`) to protect the `10,000` units/day YouTube Data API v3 quota (`100` units per `search.list`).
- **SQLite WAL & Indexes (`core/db.py`):** Enables `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON`, with indexes on `water_logs(user_id, logged_at)`, `reminders(status, due_at)`, `events(session_id, seq)`, `alarms(status, next_ring_at)`, `schedule_items(user_id, status, starts_at)`, and `tasks(user_id, status, due_at)`.

---

## 4. Frontend Render & GPU Hot-Path Optimizations

1. **`useAudioLevel.ts` Render Throttle (Applied in Quality Pass):** Quantizes smoothed RMS values (`0.001` precision), skips micro-jitter deltas `< 0.015`, throttles React state commits to `~30 Hz` (`>= 33 ms`), and pauses work while `document.hidden === true`, avoiding needless `60 Hz` full-tree re-renders on silent frames.
2. **Lazy Gesture Recognition (`useGestures.ts`):** `@mediapipe/tasks-vision` WASM (~`30 MB`) and `gesture_recognizer.task` (~`8 MB`) load via dynamic `import("@mediapipe/tasks-vision")` **only** when gestures are armed and camera vision streaming is inactive.
3. **`AuroraGL.tsx` GPU Budget & Progressive Degrade:** Renders at `0.5x` CSS scale (`DPR <= 1.5`), caps idle animation to `~30 fps` (`33.3 ms`), pauses on `document.hidden`, and auto-degrades (`0.35x` scale -> fewer shader octaves -> CSS `Aurora.tsx`) if average frame time exceeds **`24 ms` over `2000 ms`**.
