<div align="center">

# BAYMAX

**An AI that listens, sees, and looks after you — without buttons, forms, or cluttered menus.**

*Voice-first, wearable-camera-aware, consent-location-aware wellness companion and accessibility assistant built primarily for Android Chrome.*

[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](backend/pyproject.toml)
[![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)](backend/baymax/api/main.py)
[![Next.js 16](https://img.shields.io/badge/Next.js-16.5-000000?logo=nextdotjs&logoColor=white)](web/package.json)
[![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](web/package.json)
[![LiveKit Agents](https://img.shields.io/badge/LiveKit-Audio%20%2B%20Data%20Only-5436DA)](backend/baymax/agent/worker.py)
[![Google Gemini](https://img.shields.io/badge/Google-Gemini%20Live%20%26%20Vision-4285F4?logo=google&logoColor=white)](backend/baymax/vision/service.py)
[![OSM & Open-Meteo](https://img.shields.io/badge/Location-OSM%20%2B%20Open--Meteo-7EBC6F)](backend/baymax/location/providers.py)
[![Railway + Vercel](https://img.shields.io/badge/Deploy-Railway%20%2B%20Vercel-0B0D0E)](backend/railway.json)

[Overview](#2-project-overview) • [Architecture](#5-product-architecture) • [How It Works](#6-how-baymax-works) • [API Reference](#11-api-documentation) • [Setup](#9-installation-and-local-development) • [Deployment](#14-deployment-guide) • [Safety](#16-healthcare-and-accessibility-disclaimer)

</div>

---

## Table of Contents

1. [Hero & Vision](#1-hero--vision)
2. [Project Overview](#2-project-overview)
3. [The Problem and Our Approach](#3-the-problem-and-our-approach)
4. [Key Features & Implementation Matrix](#4-key-features--implementation-matrix)
5. [Product Architecture](#5-product-architecture)
6. [How BAYMAX Works](#6-how-baymax-works)
7. [Technology Stack](#7-technology-stack)
8. [Project Structure](#8-project-structure)
9. [Installation and Local Development](#9-installation-and-local-development)
10. [Environment Variables](#10-environment-variables)
11. [API Documentation](#11-api-documentation)
12. [Database and Ephemeral Data Flow](#12-database-and-ephemeral-data-flow)
13. [Visual Showcase (Placeholders)](#13-visual-showcase)
14. [Deployment Guide](#14-deployment-guide)
15. [Security and Privacy](#15-security-and-privacy)
16. [Healthcare and Accessibility Disclaimer](#16-healthcare-and-accessibility-disclaimer)
17. [Performance Observations & Future Benchmarking](#17-performance-observations--future-benchmarking)
18. [Roadmap](#18-roadmap)
19. [Contributing](#19-contributing)
20. [License & Acknowledgements](#20-license--acknowledgements)

---

## 1. Hero & Vision

> **The best interface is none.** You talk to it, show it things, and gesture at it. On the primary screen, an animated orb and subtle ambient glass feedback replace navigation menus and forms.

Built for the **Human-AI Interaction** challenge (*rethink the interface between humans and software — go beyond buttons, forms, and text boxes*), **BAYMAX** pairs an always-interruptible multilingual voice brain with wearable-perspective Gemini vision, privacy-first RAM-only location awareness, tactile haptics, and calm daily care tools.

- **Two Surfaces, One Session:**
  - **Primary Surface ([`/`](web/app/page.tsx)):** Full-screen Android Chrome experience featuring the **AuroraGL** orb, single-tap whole-screen interaction, TalkBack semantics, earcons/haptics, optional **black OLED power-save screen**, top-right glass **CameraTile**, auto-hiding glass bottom sheets, and a responsive compact **CalendarDock**.
  - **Observer Console ([`/judge`](web/app/judge/page.tsx)):** Read-only desktop companion mirroring orb state, live transcripts, `@function_tool` invocations, `<=320 px` vision thumbnails, hazard alerts, pairing QR, latency metrics, and today's persisted state.

---

## 2. Project Overview

BAYMAX is designed as a **personal wellness companion and extra pair of eyes** rather than a chat widget bolted onto a dashboard:

- **Who it helps:** Blind and low-vision users navigating everyday environments, reading printed signs/packaging, or identifying food on a plate — as well as anyone seeking a calm voice-first companion for hydration, reminders, foreground alarms, schedule management, tasks, and emotional check-ins.
- **Why Voice + Vision + Consent Location together matter:** Spoken queries alone lack situational context ("what medicine is this strip?", "is my dal hot?", "where am I right now?"). Conversely, raw vision or GPS tools without strict guardrails create dangerous overconfidence. BAYMAX unites real-time audio dialogue, structured vision schemas, deterministic safety filters, and consent-gated spatial context inside one coherent voice loop.

---

## 3. The Problem and Our Approach

Traditional mobile apps force visual precision: tiny buttons, nested menus, unannounced state changes, and disconnected timers/maps. For blind or low-vision users, or anyone wearing/carrying a phone in daily life, this creates friction at the exact moment software should feel effortless.

| Challenge Area | BAYMAX's Engineering Approach | Hard Boundary |
|---|---|---|
| **Small UI Tap Targets** | Makes the entire `/` viewport one `role="application"` tap/gesture surface with TalkBack live labels, WebAudio earcons, and distinct `navigator.vibrate` haptics. | Never requires tapping a tiny icon to operate core features (with small optional helpers `>=48 px`). |
| **Multilingual Daily Voice** | Speaks concisely (`1–3` short sentences per turn) in English, Hindi, or Hinglish via Gemini Live audio. | Voice brain only; zero unprompted markdown, emoji, or raw URLs spoken aloud. |
| **Visual Surroundings** | Streams `<=768 px` JPEGs over `WS /ws/vision` (never LiveKit video) to `google-genai` structured schemas (`describe`, `read_text`, `food`, `medicine`, `hazards`, `crossing_scene`). | **Never** certifies that a road, path, or crossing is safe/clear (`safety_filter.py` + `CROSSING_LIMITATION`). |
| **Spatial Orientation** | Keeps GPS disabled until explicit consent; computes clock/compass bearings to nearby places via OSM Nominatim/Overpass and live weather via Open-Meteo. | RAM-only (`60 s` TTL); never gives turn-by-turn walking navigation or unverified opening hours. |
| **Daily Care & Wellness** | Tracks water intake, spoken reminders, foreground alarms, overlap-aware schedules, prioritized tasks, mood logs, and consent memories in SQLite WAL. | Never diagnoses conditions, recommends medicine doses, or claims background/closed-tab alarms. |

---

## 4. Key Features & Implementation Matrix

Statuses below reflect direct verification against the source code and [docs/06-BUILD-PLAN.md](docs/06-BUILD-PLAN.md).

| Feature | What It Does & Technical Mechanism | Practical Benefit | Status |
|---|---|---|---|
| **Multilingual Real-Time Voice** | Audio-only LiveKit WebRTC + Gemini Live (`google.realtime.RealtimeModel` in `worker.py`); full barge-in interruption, English/Hindi/Hinglish switching, `lk.chat` text fallback. | Hands-free, low-latency conversation without visual clutter. | **Implemented** |
| **On-Demand Vision (`see`)** | Captures rear camera (`exact` -> `ideal: "environment"`) via `useFrameStream.ts` -> `WS /ws/vision` (or chunked `baymax.vision` fallback) -> `google-genai` structured JSON (`describe`, `read_text`, `food`, `medicine`). | Reads labels/signs verbatim, describes scenes nearest-to-farthest, maps plate dishes to clock positions (`1–12`). | **Implemented** |
| **Indoor Guiding (`GuardianLoop`)** | Scans fresh frames (`<=3 s` old) at `>=1.5 s` intervals (`hazards` schema), broadcasts priority alerts (`stop` <=2 steps calls `session.interrupt()`) over `WS /ws/agent`, triggers distinct haptic patterns + `DEGRADED_STOP_LINE` when blurry/dark/stale. | Proactive indoor obstacle awareness at chest/glasses height without replacing a cane/guide. | **Implemented** |
| **Advisory Crossing Assist** | `assess_crossing` inspects `crossing_scene` (`markings_visible`, `pedestrian_signal`, `vehicles`) + forces `CROSSING_LIMITATION` via `safety_filter.py` (EN + Hindi/Hinglish regex). | Objective environmental context while strictly refusing to judge crossing safety. | **Implemented** |
| **Consent-First Location & Weather** | OFF by default; asks verbal/thumbs-up consent (`propose_location_consent` -> `enable_location`), runs `watchPosition` + `deviceorientationabsolute`, queries OSM Nominatim/Overpass (or Google Places) + Open-Meteo (`where_am_i`, `nearby`, `suggest_for_here`). | Nearby places with relative clock directions and live weather offers with zero stored GPS history. | **Implemented** |
| **Care, Alarms, Schedule & Tasks** | Voice CRUD + SQLite WAL (`core/{alarms,schedule,tasks,water,reminders,memory,mood,summary}.py`) + unified `5 s` scheduler (`reminders_loop.py`) + WebAudio foreground alarm chime (`useAlarmAudio.ts`). | Spoken nudges, foreground alarms, schedule overlap warnings, prioritized to-dos, hydration, mood & daily summaries. | **Implemented** |
| **`AuroraGL` & Night/Light Design System** | Full-viewport raw WebGL FBM shader (`AuroraGL.tsx`) reacting to mic/agent audio (`50%` scale, `DPR<=1.5`, auto-degrade on `>24 ms` frames -> CSS `Aurora.tsx`), voice-switchable Night/Light tokens (`tokens.css`). | Expressive visual state feedback for low-vision/sighted users without heavy UI chrome. | **Implemented** |
| **Compact Calendar Dock & Glass Panels** | Responsive `CalendarDock.tsx` (`252 px` collapsible desktop card, `60 px -> 256 px` tablet rail, `16 px` phone edge drawer, `/judge` mirror), auto-hiding `<=45vh` `GlassPanel.tsx`, top-right `CameraTile.tsx` (`88x120 px`). | Instant glanceable agenda/tasks/alarms/camera verification without hiding the orb. | **Implemented** |
| **Safe Web Opener & YouTube Player** | Server-side allowlisted HTTPS URL templates (`opener.py`) with two-step user tap (`WebOpenerCard.tsx`); YouTube Data API v3 search + IFrame Player (`YouTubePlayerCard.tsx`) with voice ducking (**blocked while guiding**). | Safe external link opening (immune to popup blockers & OCR URL injection) + voice-controlled media. | **Implemented** |
| **Wearable Hardware & TalkBack** | Screen Wake Lock, OLED `#000000` power-save overlay, `visibilitychange` foreground guide-stop guard, MediaPipe gestures (`palm_stop`, `thumbs_up`, `wave`), TalkBack `aria-live` & `role="application"`. | Operable eyes-free in Chrome on Android without fighting OS sleep or tiny buttons. | **Implemented** |
| **Physical Android Device QA** | End-to-end hardware checklist in `docs/06-BUILD-PLAN.md` (real Android Chrome `>=50 fps` Aurora check, 5-min black-screen Walk test, network handoff). | Confirms real-device GPU, battery, sensor, and cellular behavior. | **Pending Device QA** |
| **Background Alarms / OAuth / `.ics`** | OS-level Web Push notifications when tab is closed; Google Calendar OAuth sync; `.ics` file upload. | Explicitly excluded in current scope (`docs/01-PRODUCT.md`, `docs/02-ARCHITECTURE.md`). | **Planned / Out of Scope** |

---

## 5. Product Architecture

BAYMAX enforces a strict service split: **LiveKit carries audio, reliable DataChannel messages, and RPCs only** — camera frames bypass LiveKit completely via FastAPI WebSockets (`WS /ws/vision`) so real-time vision never degrades voice WebRTC quality.

```mermaid
flowchart LR
  subgraph ClientPhone["Android Chrome - Primary Device (/)"]
    OrbUI["Orb + AuroraGL + Compact Dock + Glass Sheets + CameraTile"]
    Mic["Microphone Track (WebRTC Audio Only)"]
    Cam["Rear Camera (facingMode: exact/ideal environment, <=768px)"]
    Sensors["GPS (watchPosition) + deviceorientationabsolute + visibilitychange"]
    MP["Local MediaPipe Gestures (WASM)"]
  end

  subgraph ClientJudge["Laptop - Observer Console (/judge)"]
    JudgeUI["Orb Mirror + Dock Mirror + Pairing QR + Live Feed + <=320px Preview"]
  end

  subgraph LiveKitCloud["LiveKit Cloud (Audio + DataChannel + RPC Only)"]
    Room["Room: bx-XXXX (Zero Video Tracks)"]
  end

  subgraph BackendHost["Backend Container (Railway / Local Python 3.11)"]
    FastAPI["FastAPI Server (uvicorn): /api/*, /ws/vision, /ws/agent, /ws/judge"]
    Worker["LiveKit Agent Worker (Gemini Live + BaymaxAgent Tools)"]
    Scheduler["Unified 5s Scheduler (reminders, alarms, schedule pre-reminders)"]
    VisionSvc["VisionService + GuardianManager (google-genai) + safety_filter"]
    LocSvc["LocationService + Weather (OSM / Google Places + Open-Meteo)"]
    WebMedia["opener.py (WEB_ALLOWLIST) + YouTubeClient (Data API v3)"]
    RAM["RAM Stores (Frames <=3s TTL, GPS Fix <=60s TTL)"]
    SQLite[("SQLite WAL: profile, alarms, schedule_items, tasks, water_logs, reminders, memories, mood_logs, events")]
  end

  Mic -->|"WebRTC Audio"| Room
  OrbUI <-->|"DataChannel (baymax.events, baymax.client, lk.chat) + RPC"| Room
  Sensors -->|"location.fix, device.heading, device.visibility"| Room
  MP -->|"gesture.detected"| Room
  Cam -->|"WS /ws/vision (binary JPEG <=1fps)"| FastAPI
  Cam -.->|"Fallback: baymax.vision chunks -> /api/vision/frame"| Room

  Room <--> Worker
  Room -->|"Subscribe Audio + Data Only"| JudgeUI
  FastAPI -->|"WS /ws/judge (<=320px thumb + JSON)"| JudgeUI

  FastAPI --> VisionSvc
  VisionSvc --> RAM
  VisionSvc -->|"WS /ws/agent (guide.alert / vision.quota)"| Worker

  Worker --> Scheduler
  Worker -->|"Internal REST + X-Baymax-Secret"| FastAPI
  FastAPI --> LocSvc
  Worker --> WebMedia
  Worker --> SQLite
  FastAPI --> SQLite
```

---

## 6. How BAYMAX Works

### 6.1 Voice Conversation & Tool Execution Flow

```mermaid
flowchart TD
  Start(["User taps anywhere on /"]) --> Unlock["Unlock AudioContext + Request Mic + Acquire Wake Lock"]
  Unlock --> Token["POST /api/token -> LiveKit Audio/Data JWT + HMAC visionToken"]
  Token --> Join["Join LiveKit Room (bx-XXXX)"]
  Join --> Greet["Gemini Live Worker greets user (~1-2 sentences)"]
  Greet --> Listen["User speaks (EN / Hindi / Hinglish) or sends lk.chat text"]
  Listen --> Intent{"Intent / Modality Needed?"}

  Intent -->|"General / Wellness Talk"| Speak["Gemini Live generates spoken reply (1-3 sentences)"]
  Intent -->|"Care / Alarms / Tasks / Schedule"| CareTool["Execute @function_tool -> Update SQLite WAL + Emit baymax.events"]
  Intent -->|"Visual Question / Crossing"| VisionTool["RPC vision.stream -> POST /api/vision/analyze"]
  Intent -->|"Location Question"| ConsentCheck{"profile.location_enabled == 1?"}
  Intent -->|"Web / YouTube Request"| GuideCheck{"Guide mode active?"}

  ConsentCheck -->|"No (Default)"| AskConsent["propose_location_consent() -> Ask aloud + wait for yes / thumbs_up"]
  ConsentCheck -->|"Yes"| LocTool["where_am_i / nearby / suggest_for_here -> GPS_APPROX_CAVEAT"]

  GuideCheck -->|"Yes"| DeclineMedia["Polite decline (keep hearing clear while walking)"]
  GuideCheck -->|"No"| SafeMedia["opener.py allowlist (web.pending tap) or YouTube Data API v3"]

  CareTool --> Speak
  VisionTool --> Speak
  AskConsent --> Speak
  LocTool --> Speak
  DeclineMedia --> Speak
  SafeMedia --> Speak

  Speak --> Listen
```

### 6.2 Vision & Indoor Guide Mode Pipeline (`GuardianLoop`)

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant Phone as Phone (useFrameStream.ts)
  participant WS as FastAPI (/ws/vision & VisionService)
  participant Guard as GuardianManager
  participant Filter as safety_filter.py
  participant Agent as BaymaxAgent + LiveKit Session

  User->>Agent: "Guide me indoors"
  Agent->>Phone: LiveKit RPC vision.stream {on: true, facing: "rear", fps: 1}
  Agent->>Guard: POST /api/vision/guide {room, active: true}
  Agent-->>User: "I'm an extra pair of eyes, not a replacement for your cane or guide."

  loop Every >=1.5s while guide_active == true
    Phone->>Phone: Capture rear cam (<=768px, JPEG 0.7), skip unchanged 32x32 luma frames (2.4s heartbeat)
    Phone->>WS: Send binary JPEG frame -> RAM LatestFrame (3s TTL)
    Guard->>WS: analyze(room, "hazards") if frame hash changed
    WS->>Filter: Validate HazardsResult (clock 9-3, no 'safe'/'clear' field) + sanitize_vision_text()
    alt Frame missing / stale (>3s) or scene_quality != ok
      Guard->>Agent: WS /ws/agent -> degraded notice (10s repeat cooldown)
      Agent-->>User: "Camera view is unclear. Please stop and wait until the view recovers."
    else Hazard urgency == "stop" (<= ~2 steps)
      Guard->>Agent: WS /ws/agent {urgency: "stop", clock, steps, text}
      Agent->>Agent: session.interrupt() immediately
      Agent->>Phone: RPC ui.pulse {kind: "stop"} + vibrate [220,70,220,70,220]
      Agent-->>User: Urgent spoken warning
    else Hazard urgency in ("caution", "info") & 4s cooldown elapsed
      Guard->>Agent: WS /ws/agent alert
      Agent->>Phone: RPC ui.pulse + spoken callout
    end
  end
```

### 6.3 Client Orb & Overlay State Machine

```mermaid
stateDiagram-v2
  [*] --> disconnected
  disconnected --> initializing: First screen tap (mic + AudioContext)
  initializing --> idle: LiveKit connected
  idle --> listening: Voice activity detected
  listening --> thinking: Processing speech / tool call
  thinking --> speaking: Agent audio active
  speaking --> listening: Barge-in speech / single tap / palm_stop
  speaking --> idle: Turn finished
  idle --> resting: 90s idle timeout or 600ms hold
  resting --> listening: Tap anywhere or MediaPipe wave

  state ConcurrentOverlays {
    [*] --> Standard
    Standard --> Seeing: vision.stream on (cyan dashed ring + CameraTile)
    Standard --> Guiding: start_guiding (emerald dot, Dock auto-hidden)
    Standard --> AlarmRinging: alarm.ringing (WebAudio ramp, tap=snooze, hold=dismiss)
    Standard --> PowerSave: Double-tap (#000000 OLED screen, WakeLock kept)
  }
```

---

## 7. Technology Stack

All versions and dependencies below are verified directly against [backend/pyproject.toml](backend/pyproject.toml), [web/package.json](web/package.json), and backend integration modules.

| Layer | Technology | Purpose | Where It Is Used |
|---|---|---|---|
| **Frontend Framework** | Next.js `16.5.1` (App Router), React `19.3.1`, TypeScript `^5` | Serves `/` (Primary Orb), `/judge` (Observer), and local HTTP+WS proxy | `web/app/`, `web/server.mjs`, `web/next.config.ts` |
| **Styling & Visuals** | Tailwind CSS `4.3.3`, Raw WebGL Fragment Shader (`AuroraGL`), CSS Custom Properties | Night/Light themes, translucent glass tokens, real-time FBM aurora shader | `web/styles/tokens.css`, `web/components/AuroraGL.tsx`, `web/components/Orb.tsx` |
| **Realtime Audio & RPC** | LiveKit Cloud (`livekit-client ^2.26.3`, `@livekit/components-react ^2.9.26`, `livekit-api >=2.0.1`) | Audio-only WebRTC, reliable DataChannels, phone RPC invocation, single-use JWTs | `web/lib/useBaymax.ts`, `backend/baymax/api/tokens.py` |
| **Voice AI Brain** | `livekit-agents[google] ~=1.8` (`Gemini Live`, default `gemini-3.8-live`) | Streaming conversational audio, barge-in handling, multilingual `@function_tool` orchestration | `backend/baymax/agent/worker.py`, `baymax_agent.py` |
| **Vision AI** | `google-genai` SDK (`gemini-3.8-flash` + fallback chain), Pillow `>=13.0.0` | Structured JSON scene/OCR/food/medicine/hazard/crossing analysis & `<=320 px` judge thumbnails | `backend/baymax/vision/service.py`, `schemas.py` |
| **On-Device Gestures** | `@mediapipe/tasks-vision ^1.3.0` + self-hosted WASM/TFLite assets | Client-side palm stop, thumbs-up confirm, and wake wave without server round-trips | `web/lib/useGestures.ts`, `web/public/mediapipe/`, `web/public/models/` |
| **Backend API & Runtime** | Python `>=3.11`, FastAPI `>=0.165.2`, Uvicorn `>=0.56.0`, Pydantic `>=2.14.4`, `aiohttp` | Token issuance, state hydration, WS streams (`/ws/*`), safety filtering, background loops | `backend/baymax/api/`, `backend/start_cloud.py` |
| **Database** | Python stdlib `sqlite3` (WAL mode) | Stores profile, water, reminders, memories, mood logs, alarms, schedule items, tasks, audit events | `backend/baymax/core/db.py` |
| **Location & Weather** | OpenStreetMap Nominatim + Overpass (`LOCATION_PROVIDER=osm`), optional Google Places API (New), Open-Meteo | Reverse geocoding, category nearby search + clock bearings, live temp/UV/rain forecasts | `backend/baymax/location/{providers,weather,directions,service}.py` |
| **Safe Media & Pairing** | YouTube Data API v3 (`youtube.py`), YouTube IFrame Player API, `qrcode.react ^4.2.0` | Embeddable video search, audio ducking player, server-built URL allowlist, pairing QR | `backend/baymax/web/{opener,youtube}.py`, `web/components/{WebOpenerCard,YouTubePlayerCard}.tsx` |
| **Cloud & Tooling** | Docker + Railway (`railway.json`), Vercel (`vercel.json`), Render (`render.yaml`), `uv`, `pytest`, `ruff`, `eslint` | Dual-service cloud deployment, testing, linting, local multi-service launch | `backend/Dockerfile`, `scripts/dev.ps1`, `backend/tests/` |

---

## 8. Project Structure

```text
baymax-handoff/
├── AGENTS.md                           # Build rules, phase gates & doc-first contract
├── .env.example                        # Safe template for backend & Next.js environment variables
├── render.yaml                         # Secondary Docker deploy blueprint for Render
├── vercel.json                         # Vercel services config & /api + /ws rewrites
├── docs/
│   ├── 01-PRODUCT.md                   # Vision, principles, scope & non-goals
│   ├── 02-ARCHITECTURE.md              # Architecture diagram & deployment split
│   ├── 03-PROTOCOL.md                  # Binding REST, WS, DataChannel, RPC, tool & SQLite schemas
│   ├── 04-PERSONA-AND-SAFETY.md        # Persona, BASE_INSTRUCTIONS, binding safety contract & red-team cases
│   ├── 05-UX-AND-ORB.md                # Design tokens, AuroraGL, Dock, CameraTile, sensors & TalkBack spec
│   ├── 06-BUILD-PLAN.md                # Phase checklists, verified deviations & physical Android checklist
│   ├── 07-DEMO-AND-RISKS.md            # Demo script & operational risk register
│   ├── 08-VISION-AND-QUOTAS.md         # API quotas, caching rules, Railway pricing & YouTube limits
│   └── 09-ACCESSIBILITY-AND-SAFETY-TESTS.md
├── scripts/
│   ├── dev.ps1                         # Starts FastAPI (:8000), worker dev & Web (:3000) on Windows
│   ├── dev.sh                          # Starts backend, worker & web on Linux/macOS
│   ├── fetch-mediapipe-assets.sh       # Downloads local MediaPipe WASM/model files
│   └── reset-demo.sh                   # Removes local baymax.db* files for fresh demo state
├── backend/
│   ├── Dockerfile                      # python:3.11-slim + uv + Silero/TurnDetector pre-fetch -> start_cloud.py
│   ├── railway.json                    # Railway Dockerfile builder, /api/health & restart policy
│   ├── pyproject.toml                  # Python dependencies, ruff & pytest configuration
│   ├── main.py                         # FastAPI ASGI export
│   ├── start_cloud.py                  # Combined cloud supervisor (uvicorn 0.0.0.0:$PORT + agent worker + /data DB)
│   ├── baymax/
│   │   ├── config.py                   # Typed Pydantic Settings & environment parsing
│   │   ├── agent/                      # baymax_agent.py, worker.py, prompts.py, events.py, reminders_loop.py
│   │   ├── api/                        # main.py, tokens.py, routes_state.py, routes_vision.py, routes_location.py
│   │   ├── core/                       # db.py, alarms.py, schedule.py, tasks.py, water.py, reminders.py, memory.py, mood.py, summary.py, profile.py, events_log.py
│   │   ├── location/                   # service.py, providers.py, weather.py, directions.py
│   │   ├── vision/                     # service.py, guardian.py, schemas.py, safety_filter.py
│   │   └── web/                        # opener.py (allowlisted HTTPS templates), youtube.py (Data API v3)
│   └── tests/                          # 11 pytest suites (API, vision, guardian, safety_filter, location, care, schedule, web/media, worker)
└── web/
    ├── package.json                    # Next.js 16, React 19, LiveKit client, MediaPipe, Tailwind CSS
    ├── next.config.ts                  # /api/* dev rewrite & *.trycloudflare.com allowedDevOrigins
    ├── server.mjs                      # Single-origin Node HTTP + WS /ws/* upgrade proxy for HTTPS tunnels
    ├── styles/tokens.css               # Night/Light CSS variables & glass fallback rules
    ├── app/
    │   ├── page.tsx                    # Primary full-screen Orb & wearable UX (/)
    │   ├── judge/page.tsx              # Read-only Observer Dashboard & pairing view (/judge)
    │   └── layout.tsx / globals.css
    ├── components/
    │   ├── AuroraGL.tsx / Aurora.tsx   # WebGL shader aurora + CSS curtain fallback
    │   ├── Orb.tsx / OrbEyes.tsx / WaterRing.tsx
    │   ├── CameraTile.tsx              # Local top-right 88x120px stream preview + expanded hazard overlay
    │   ├── GlassPanel.tsx              # Auto-hiding <=45vh bottom sheets (alarms, schedule, tasks, water)
    │   ├── WebOpenerCard.tsx           # Two-step user-tap card for web.pending
    │   ├── YouTubePlayerCard.tsx       # Official YouTube IFrame Player with ducking & safety auto-pause
    │   ├── KeyboardFallback.tsx        # Minimal accessible text input helper
    │   ├── dock/                       # CalendarDock.tsx (252px desktop / rail / drawer) & MonthGrid.tsx
    │   ├── panels/                     # AlarmsPanel.tsx, SchedulePanel.tsx, TasksPanel.tsx
    │   └── judge/                      # Feed.tsx, Latency.tsx, PairingQR.tsx, SeenFrame.tsx, TodayState.tsx
    └── lib/
        ├── api.ts / protocol.ts / serverBackend.ts
        ├── useBaymax.ts                # LiveKit room connection, RPC handlers, DataChannel & state sync
        ├── useFrameStream.ts           # Camera capture (<=768px JPEG), 32x32 diff skip & /ws/vision + fallback
        ├── useDeviceHeading.ts         # deviceorientationabsolute + circular EMA smoothing
        ├── useLocation.ts              # Consent-gated navigator.geolocation.watchPosition (fast GPS -> fallback)
        ├── useGestures.ts              # Local MediaPipe WASM gesture recognizer
        └── useAudioLevel.ts / useAlarmAudio.ts / useEarcons.ts / useTheme.ts
```

---

## 9. Installation and Local Development

### Prerequisites

- **Python `3.11+`** and **[uv](https://docs.astral.sh/uv/)**
- **Node.js `20+`** and `npm`
- **LiveKit Cloud** project (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`)
- **Google AI Studio API key** (`GOOGLE_API_KEY`)
- **Optional:** Google Cloud `YOUTUBE_API_KEY` (YouTube Data API v3) and [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) for Android Chrome HTTPS testing

### Step 1: Clone & Configure Environment

```bash
git clone https://github.com/meowd1/BAYMAX.git
cd BAYMAX
cp .env.example .env
# Windows PowerShell: copy .env.example .env
```

Edit `.env` at the repository root and set at minimum `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `GOOGLE_API_KEY`, and `NEXT_PUBLIC_LIVEKIT_URL`. SQLite (`baymax.db`) initializes automatically on startup via `migrate()` in [backend/baymax/core/db.py](backend/baymax/core/db.py).

### Step 2: Install Dependencies

```bash
# Backend virtual environment (.venv inside backend/)
cd backend
uv sync

# Frontend packages
cd ../web
npm install
cd ..
```

*(Note: Local MediaPipe assets are already committed under `web/public/mediapipe/` and `web/public/models/`. To refresh them on bash, run `bash scripts/fetch-mediapipe-assets.sh`.)*

### Step 3: Run Backend, LiveKit Agent Worker, and Frontend

**Option A — One-command launcher:**

- **Windows PowerShell:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
  ```
- **Linux / macOS:**
  ```bash
  bash scripts/dev.sh
  ```

**Option B — Manual 3-terminal startup (to observe logs independently):**

```bash
# Terminal 1: FastAPI API + WebSocket hub (:8000)
cd backend
uv run uvicorn baymax.api.main:app --port 8000 --reload

# Terminal 2: LiveKit Agent Worker (Gemini Live + tools)
cd backend
uv run python -m baymax.agent.worker dev

# Terminal 3: Next.js + Single-Origin WS Proxy (:3000)
cd web
npm run dev
```

### Step 4: Expose HTTPS for Android Chrome & Verify URLs

Because mobile Chrome requires a secure context (`HTTPS` / `WSS`) for camera, mic, orientation, wake lock, and geolocation:

```bash
cloudflared tunnel --url http://localhost:3000
```

| Local / Tunnel URL | Role |
|---|---|
| `http://localhost:8000/api/health` | FastAPI healthcheck & worker status JSON |
| `http://localhost:3000/judge` | Laptop observer console & QR pairing screen |
| `http://localhost:3000/` (or `https://<tunnel>.trycloudflare.com/`) | Primary mobile/desktop Orb surface |

---

## 10. Environment Variables

All keys read by [backend/baymax/config.py](backend/baymax/config.py) and [.env.example](.env.example). Keep secret keys exclusively on the backend / Railway; expose only `NEXT_PUBLIC_*` to the browser.

### Backend & Worker Variables

| Variable | Service(s) | Purpose | Requirement & Default |
|---|---|---|---|
| `LIVEKIT_URL` | FastAPI + Worker | LiveKit Cloud WebSocket URL (`wss://...`) | **Required** |
| `LIVEKIT_API_KEY` | FastAPI + Worker | LiveKit server API key | **Required** |
| `LIVEKIT_API_SECRET` | FastAPI + Worker | LiveKit server API secret + HMAC key fallback for vision WS tokens | **Required** |
| `GOOGLE_API_KEY` | FastAPI Vision + Worker | Google AI Studio key for Gemini Live voice and `google-genai` vision | **Required** |
| `VISION_INTERNAL_SECRET` | FastAPI <-> Worker | Shared `X-Baymax-Secret` for `/api/vision/*`, `/api/location/*`, `/ws/agent` | Optional (default `"baymax-local-internal"` — **override in prod**) |
| `BAYMAX_AGENT_NAME` | FastAPI + Worker | LiveKit explicit dispatch agent name | Optional (`"baymax"`) |
| `BAYMAX_DB_PATH` | FastAPI + Worker | SQLite WAL file path | Optional (`./baymax.db`, auto `/data/baymax.db` if `/data` exists) |
| `BAYMAX_TZ` | FastAPI + Worker | Local display timezone for alarms, schedule, water & summaries | Optional (`"Asia/Kolkata"`) |
| `FRONTEND_ORIGIN` | FastAPI CORS | Comma-separated allowed frontend origins | Optional (`"http://localhost:3000"`) |
| `BACKEND_URL` | Worker + `web/server.mjs` | URL used by Worker & Node WS proxy to reach FastAPI | Optional (`http://127.0.0.1:8000`) |
| `GEMINI_MODEL` | Worker | Primary Gemini Live audio model | Optional (`"gemini-3.8-live"`) |
| `GEMINI_FALLBACK_MODEL` | Worker | Documented fallback live model | Optional (`"gemini-2.5-flash-native-audio-preview-12-2025"`) |
| `GEMINI_VOICE` | Worker | Gemini Live TTS voice preset | Optional (`"Aoede"`) |
| `GEMINI_VISION_MODEL` | FastAPI Vision | Primary `google-genai` vision model | Optional (`"gemini-3.8-flash"`) |
| `GEMINI_VISION_FALLBACK_MODEL` | FastAPI Vision | Comma-separated fallback models on `429`/`503`/`504` | Optional (`"gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.5-flash"`) |
| `VISION_MAX_FPS` | FastAPI Vision | Maximum frame cadence target | Optional (`1`) |
| `VISION_ANALYSIS_MIN_INTERVAL_MS` | `GuardianManager` | Minimum interval between `hazards` scans | Optional (`1500` ms) |
| `GUIDE_ALERT_COOLDOWN_MS` | `GuardianManager` | Minimum cooldown between non-`stop` spoken hazard alerts | Optional (`4000` ms) |
| `VISION_RPM_CAP` | `VisionService` | Global per-minute Gemini vision request cap | Optional (`12` RPM) |
| `VISION_FRAME_TTL_S` | `VisionService` | RAM frame expiry age before discard | Optional (`3.0` s) |
| `LOCATION_PROVIDER` | `LocationService` | Reverse-geocode/places provider (`"osm"` or `"google"`) | Optional (`"osm"`) |
| `NOMINATIM_USER_AGENT` | `LocationService` | Identifying HTTP `User-Agent` required by OSM Nominatim/Overpass | Optional (`"BAYMAX-Companion/0.2 (https://github.com/meowd1/BAYMAX)"`) |
| `GOOGLE_MAPS_API_KEY` | `LocationService` | Optional server-side Google Places API (New) key | Optional (`""`) |
| `OPEN_METEO_BASE_URL` | `WeatherService` | Open-Meteo Forecast API endpoint | Optional (`https://api.open-meteo.com/v1/forecast`) |
| `LOCATION_STALE_SECONDS` | `LocationService` | Max age of RAM GPS fix before marked stale | Optional (`60` s) |
| `LOCATION_MIN_ACCURACY_M` | `LocationService` | Accuracy threshold in metres before marked coarse | Optional (`50` m) |
| `SUGGESTION_COOLDOWN_MIN` | `LocationService` | Minimum spacing for proactive weather/care offers | Optional (`30` min) |
| `EMERGENCY_NUMBER`, `AMBULANCE_NUMBER` | Agent Prompts | Spoken local emergency / ambulance numbers | Optional (`"112"`, `"108"`) |
| `MENTAL_HEALTH_HELPLINE_NAME`, `MENTAL_HEALTH_HELPLINE_NUMBER` | Agent Prompts | Crisis support helpline spoken when needed | Optional (`"Tele-MANAS"`, `"14416"`) |
| `REST_AFTER_IDLE_SECONDS`, `WATER_GOAL_ML`, `GLASS_ML` | Behavior / Core | Idle rest timeout & daily water defaults | Optional (`90`, `2000`, `250`) |
| `DEFAULT_THEME`, `AURORA_ENABLED`, `AURORA_MODE`, `AURORA_MAX_DPR`, `DOCK_DEFAULT` | UI Defaults | Night/Light theme, Aurora mode, DPR clamp, Dock default | Optional (`"night"`, `true`, `"auto"`, `1.5`, `"auto"`) |
| `WEB_ALLOWLIST` | `opener.py` | Comma-separated HTTPS domains allowed in `open_site` | Optional (`youtube.com,youtu.be,google.com,maps.google.com,wikipedia.org,mail.google.com,calendar.google.com`) |
| `YOUTUBE_API_KEY` | `YouTubeClient` | Server-side YouTube Data API v3 key (**Railway only, never Vercel**) | Optional (`""`) |
| `MEDIA_DUCK_LEVEL` | Agent + UI | Player volume percentage (`0–100`) while user/agent speaks | Optional (`20`) |
| `ALARM_MAX_RING_SECONDS`, `ALARM_MAX_AUTO_SNOOZES`, `PANEL_DEFAULT_TTL_SECONDS` | Scheduler + UI | Alarm auto-snooze limits & bottom-sheet auto-hide TTL | Optional (`120`, `3`, `8`) |

### Frontend Public Variables (`web/`, safe for browser)

| Variable | Purpose | Requirement & Default |
|---|---|---|
| `NEXT_PUBLIC_LIVEKIT_URL` | Browser LiveKit WebSocket endpoint (`wss://...`) | **Required** |
| `NEXT_PUBLIC_BACKEND_URL` | Direct backend origin (set to `https://<service>.up.railway.app` on Vercel) | Required when frontend & backend live on separate hosts (`""` locally via proxy) |
| `NEXT_PUBLIC_DEFAULT_THEME`, `NEXT_PUBLIC_AURORA_ENABLED`, `NEXT_PUBLIC_AURORA_MODE`, `NEXT_PUBLIC_AURORA_MAX_DPR`, `NEXT_PUBLIC_DOCK_DEFAULT` | Client visual configuration mirrors | Optional (`night`, `true`, `auto`, `1.5`, `auto`) |
| `NEXT_PUBLIC_MEDIA_DUCK_LEVEL`, `NEXT_PUBLIC_ALARM_MAX_RING_SECONDS`, `NEXT_PUBLIC_ALARM_MAX_AUTO_SNOOZES`, `NEXT_PUBLIC_PANEL_DEFAULT_TTL_SECONDS` | Client playback ducking, alarm, and panel timings | Optional (`20`, `120`, `3`, `8`) |

---

## 11. API Documentation

All REST routes are served by FastAPI (`backend/baymax/api/`). Routes tagged **Internal Auth** require the `X-Baymax-Secret` header matching `VISION_INTERNAL_SECRET` (or unauthenticated loopback `127.0.0.1`/`::1`/`localhost` when no header is supplied).

### 11.1 HTTP REST Endpoints

| Method | Endpoint | Purpose | Auth |
|---|---|---|---|
| `GET` | `/api/health` | Returns system readiness booleans (`ok`, `livekit`, `gemini_key`, `google_maps_key`, `internal_secret_set`, `db`) & `worker` (`"running"`\|`"stopped"`) | Public (no secrets) |
| `POST` | `/api/session` | Creates room (`bx-XXXX`), 6-char single-use `pairCode`, `phoneUrl`, `judgeToken`, and `visionToken` (`judge`) | Public |
| `POST` | `/api/token` | Validates `pairCode` (for paired rooms), dispatches agent, returns `phone` LiveKit JWT + HMAC `visionToken` | Public (pair code gated) |
| `GET` | `/api/state/today?room=` | Hydrates Dock & `/judge` (`water`, `reminders`, `alarms`, `schedule`, `schedule_month`, `tasks`, `memories`, `moods`, `summary_hint`, `guide_state`, `alerts`, `location_enabled`) | Public |
| `DELETE` | `/api/memories/{memory_id}` | Deletes a saved consented memory by ID | Public |
| `GET` | `/api/export` | Exports non-ephemeral user care/schedule data & recent `100` `events` (never includes images or GPS coords) | Public |
| `POST` | `/api/vision/frame` | RAM-only HTTP base64 fallback frame ingest (`<=750 KB`) used by worker DataChannel chunk reassembly | Internal Auth |
| `POST` | `/api/vision/analyze` | Analyzes latest fresh RAM frame (`<=3 s`) via `google-genai` for `describe`, `read_text`, `food`, `medicine`, `hazards`, `crossing_scene` | Internal Auth |
| `POST` | `/api/vision/guide` | Starts/stops per-room `GuardianManager` background obstacle loop | Internal Auth |
| `POST` | `/api/location/fix` | Stores latest `{lat, lon, accuracy_m, speed, heading, ts}` in RAM only | Internal Auth |
| `POST` | `/api/location/heading` | Updates device heading (`heading_deg`, `source`) for relative clock directions | Internal Auth |
| `POST` | `/api/location/where` | Reverse-geocodes RAM fix into speakable area + emergency readout + GPS caveat (no raw coords) | Internal Auth |
| `POST` | `/api/location/nearby` | Returns up to 3 nearby OSM/Google places + approx distance + bearing (no raw coords) | Internal Auth |
| `POST` | `/api/location/suggest` | Combines Open-Meteo weather, time of day, water/reminders/memories; respects 30 min cooldown & guide suppression | Internal Auth |
| `POST` | `/api/location/clear` | Clears in-memory location fix & cached weather suggestions for the room | Internal Auth |

#### Selected Request / Response Examples

<details>
<summary><strong><code>POST /api/session</code> &amp; <code>POST /api/token</code></strong></summary>

```json
// POST /api/session -> 200 OK
{
  "room": "bx-7K2F",
  "pairCode": "9P4LQX",
  "phoneUrl": "https://baymax.example/?room=bx-7K2F&pair=9P4LQX",
  "judgeToken": "eyJ...",
  "livekitUrl": "wss://your-project.livekit.cloud",
  "visionToken": "7b22726f6f6d22..."
}

// POST /api/token body:
{ "room": "bx-7K2F", "pairCode": "9P4LQX", "role": "phone" }
// -> 200 OK:
{
  "room": "bx-7K2F",
  "token": "eyJ...",
  "livekitUrl": "wss://your-project.livekit.cloud",
  "visionToken": "7b22726f6f6d22..."
}
```

</details>

<details>
<summary><strong><code>POST /api/vision/analyze</code> &amp; <code>POST /api/location/where</code></strong></summary>

```json
// POST /api/vision/analyze body (header X-Baymax-Secret):
{ "room": "bx-7K2F", "task": "food", "question": "What is on my plate?" }
// -> 200 OK:
{
  "task": "food",
  "result": {
    "dishes": [
      { "name": "steamed rice", "clock_position_on_plate": 12, "notes": "" },
      { "name": "yellow dal", "clock_position_on_plate": 4, "notes": "liquid" }
    ],
    "steam_or_hot_visible": true,
    "uncertainties": ["Exact spices or allergens cannot be verified visually"],
    "scene_quality": "ok",
    "captured_at": 1765271000.5
  },
  "filtered_summary": "At 12 o'clock on your plate is steamed rice, at 4 o'clock is yellow dal. Steam or hot indicators appear visible. I cannot verify ingredients, allergens, or temperature.",
  "captured_at": 1765271000.5,
  "filtered": false,
  "model": "gemini-3.5-flash-lite"
}

// POST /api/location/where body (header X-Baymax-Secret):
{ "room": "bx-7K2F" }
// -> 200 OK (zero raw lat/lon exposed):
{
  "summary": "You appear to be near MG Road, Bengaluru.",
  "emergency_readout": "If you need to tell emergency services, say you are near MG Road, Bengaluru.",
  "approximate": true,
  "coarse": false,
  "stale": false
}
```

</details>

### 11.2 WebSocket Endpoints (`/ws/*`)

| Endpoint | Direction | Payload Contract | Auth |
|---|---|---|---|
| `WS /ws/vision?room=&token=` | Phone -> Backend | Binary JPEG frames (`<=768 px`, quality `~0.7`, `<=1 fps`) + JSON `{"type":"hello","mode":"wearable\|handheld","facing":"rear\|front"}` | HMAC `visionToken` (`role="phone"`) |
| `WS /ws/agent?room=&secret=` | Backend -> Worker | JSON alerts `{type:"guide.alert", urgency, text, clock, steps, captured_at}` or `{type:"vision.quota", message}` | `secret == VISION_INTERNAL_SECRET` |
| `WS /ws/judge?room=&token=` | Backend -> `/judge` | Read-only `judge.snapshot` (`<=320 px` base64 JPEG thumbnail at `<=1 fps`, `analysis`, `guide_state`, last 10 `alerts`) | HMAC `visionToken` (`role="judge"`) |

### 11.3 LiveKit DataChannels & Phone RPCs

- **Agent -> Clients (`baymax.events`, reliable):** `session.started`, `session.ended`, `state.changed`, `transcript.user`, `transcript.agent`, `tool.call`, `water.updated`, `reminder.created`/`due`/`updated`, `memory.proposed`/`saved`/`deleted`, `mood.logged`, `vision.analysis`, `guide.state`, `guide.alert`, `location.state`, `location.used`, `alarm.created`/`ringing`/`snoozed`/`dismissed`/`cancelled`, `schedule.updated`, `task.updated`, `panel.show`, `ui.theme`, `ui.dock`, `web.pending`, `web.opened`, `media.state`, `gesture.ack`, `summary.generated`, `safety.flag`, `latency.metric`, `error`.
- **Client -> Agent (`baymax.client`, reliable):** `gesture.detected`, `client.hello`, `client.rest`, `device.visibility`, `device.heading`, `location.fix`, `location.consent`, `alarm.action`, `media.action`, `task.action`, `web.opened` (plus `baymax.vision` chunk fallback & `lk.chat` text).
- **Phone LiveKit RPCs:** `vision.stream {on, facing, fps}`, `location.set {enabled}`, `ui.pulse {kind}`.

---

## 12. Database and Ephemeral Data Flow

BAYMAX separates **persistent companion state** (SQLite in WAL mode, UTC ISO timestamps formatted in `BAYMAX_TZ`) from **ephemeral sensor state** (RAM-only, automatically evicted):

- **RAM-only `VisionService` (`_rooms`):** Keeps **only one `LatestFrame`** per room with a **`3.0 s` TTL**. Never written to SQLite or disk.
- **RAM-only `LocationService`:** Keeps **only the latest `LocationFix`** per room with a **`60 s` TTL**. Coordinates (`lat`, `lon`) are **never** returned to Gemini Live, written to SQLite `events`, or printed to logs.

```mermaid
erDiagram
  profile ||--o{ water_logs : logs
  profile ||--o{ reminders : sets
  profile ||--o{ memories : consents
  profile ||--o{ mood_logs : tracks
  profile ||--o{ alarms : rings
  profile ||--o{ schedule_items : schedules
  profile ||--o{ tasks : organizes
  sessions ||--o{ events : audits

  profile {
    text user_id PK
    text name
    text language_pref
    integer water_goal_ml
    integer glass_ml
    text timezone
    integer location_enabled
    integer proactive_suggestions
  }
  alarms {
    integer id PK
    text label
    text time_of_day
    text repeat
    text next_ring_at
    text status
    text snooze_until
    integer auto_snoozed_count
  }
  schedule_items {
    integer id PK
    text title
    text starts_at
    text ends_at
    text location
    integer remind_before_min
    text notified_at
    text status
  }
  tasks {
    integer id PK
    text title
    text due_at
    text priority
    text status
    text completed_at
  }
  reminders {
    integer id PK
    text title
    text due_at
    text repeat
    text status
    text fired_at
  }
  water_logs {
    integer id PK
    integer amount_ml
    text label
    text logged_at
  }
  memories {
    integer id PK
    text text
    text category
    text status
    text confirmed_via
  }
  mood_logs {
    integer id PK
    integer score
    text label
    text logged_at
  }
  sessions {
    text id PK
    text room
    text started_at
    text ended_at
  }
  events {
    integer id PK
    text session_id FK
    integer seq
    integer ts
    text type
    text data
  }
```

A single background coroutine ([backend/baymax/agent/reminders_loop.py](backend/baymax/agent/reminders_loop.py)) ticks every `5 s` to trigger spoken `reminders`, transition due `alarms` (`active` -> `ringing`, auto-snooze up to `3` times), and announce `schedule_items` pre-reminders — always yielding if guide mode has an active `caution`/`stop` alert.

---

## 13. Visual Showcase

> **Note:** No rendered screenshots or GIF captures exist inside the repository yet (only default Next.js SVGs and MediaPipe assets exist in `web/public/`). Add captures under `docs/assets/` using the exact filenames below when preparing hackathon submissions or releases.

| Surface / Flow | Capture Placeholder (To Be Added) | What to Capture |
|---|---|---|
| **Primary Orb & AuroraGL (`/`)** | `docs/assets/01-homepage-aurora-orb.png` *(placeholder — not yet in repo)* | Night theme `#0A1020 -> #0E1C2E` WebGL FBM aurora curtains, centered orb + blinking oval eyes, voice caption, and compact top-left `252 px` Calendar Dock. |
| **Animated Listening / Speaking Orb** | `docs/assets/02-orb-voice-states.gif` *(placeholder — not yet in repo)* | Audio-reactive aurora ribbons pulsing with voice envelope + Light/Night voice theme toggle. |
| **Vision & Guide CameraTile** | `docs/assets/03-vision-camera-tile.png` *(placeholder — not yet in repo)* | Top-right `88x120 px` (or expanded `60%`) glass `CameraTile` with `"LIVE"`, `"AI sees this"`, and hazard clock overlays. |
| **Glass Sheets & YouTube Player** | `docs/assets/04-panels-and-media.png` *(placeholder — not yet in repo)* | Auto-hiding `<=45vh` bottom sheet (`AlarmsPanel` / `TasksPanel`) or `YouTubePlayerCard` with voice ducking / `WebOpenerCard` pending-open tap prompt. |
| **Judge Observer Console (`/judge`)** | `docs/assets/05-judge-console.png` *(placeholder — not yet in repo)* | Laptop split view showing QR pairing, live transcript feed, `@function_tool` trace, `<=320 px` thumbnail, alerts, latency, and persistent Dock mirror. |
| **Android Mobile & Power-Save Mode** | `docs/assets/06-mobile-android-oled.png` *(placeholder — not yet in repo)* | Portrait Android Chrome edge-handle swipe drawer alongside `#000000` black power-save screen while guiding stays active. |

---

## 14. Deployment Guide

BAYMAX uses a **two-platform production topology** because Vercel serverless functions cannot keep the persistent `livekit-agents` worker online or maintain stateful WebSockets (`/ws/vision`, `/ws/judge`).

### Primary Architecture: Railway (Backend + Worker) + Vercel (Frontend)

1. **Deploy Backend & Agent Worker on Railway (`backend/`):**
   - Create a Railway service from this repository with **Root Directory = `backend`**.
   - Railway reads [backend/railway.json](backend/railway.json) and builds [backend/Dockerfile](backend/Dockerfile), starting [backend/start_cloud.py](backend/start_cloud.py) (runs `uvicorn baymax.api.main:app --host 0.0.0.0 --port $PORT` + `baymax.agent.worker start`, exiting non-zero if either child process fails).
   - Attach a **Persistent Volume** at **`/data`** (`start_cloud.py` automatically selects `/data/baymax.db` when `/data` exists).
   - Set environment variables: `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `GOOGLE_API_KEY`, `VISION_INTERNAL_SECRET`, `FRONTEND_ORIGIN` (`https://<your-vercel-domain>`), `BAYMAX_TZ`, `LOCATION_PROVIDER=osm`, `NOMINATIM_USER_AGENT`, plus optional `YOUTUBE_API_KEY` (**Railway only**).
   - Select region closest to your LiveKit Cloud region (e.g., `asia-southeast1` Singapore for India South).
   - Verify healthcheck at `/api/health` returns `{"ok": true, "worker": "running", ...}`.

2. **Deploy Frontend on Vercel (`web/`):**
   - Configure `NEXT_PUBLIC_LIVEKIT_URL` and `NEXT_PUBLIC_BACKEND_URL=https://<your-railway-domain>` in Vercel Environment Variables (`vercel.json` is also included at repo root).
   - **Never** add `GOOGLE_API_KEY`, `YOUTUBE_API_KEY`, or `LIVEKIT_API_SECRET` to Vercel or `NEXT_PUBLIC_*`.

3. **Hosting & Cost Notes ([docs/08-VISION-AND-QUOTAS.md](docs/08-VISION-AND-QUOTAS.md)):**
   - **Railway Hobby (`$5/mo`)** runs always-on with `$5` included usage; Railway **Free** sleeps when idle and is unsuitable for 24/7 LiveKit dispatch.
   - **Secondary alternatives:** [render.yaml](render.yaml) provides a Docker blueprint for Render, or LiveKit Cloud Agents can host the worker via `lk agent create` using [backend/Dockerfile](backend/Dockerfile).

---

## 15. Security and Privacy

| Security / Privacy Control | Verified Implementation |
|---|---|
| **Zero Client-Side Secrets** | `GOOGLE_API_KEY`, `GOOGLE_MAPS_API_KEY`, `YOUTUBE_API_KEY`, `LIVEKIT_API_KEY`/`SECRET`, and `VISION_INTERNAL_SECRET` live only in backend env. Browser reads only `NEXT_PUBLIC_*` public config and short-lived scoped tokens. |
| **Token & Internal Route Auth** | `POST /api/token` checks single-use 6-char room pairing codes (`PairingStore`, `600 s` TTL); `/ws/vision` and `/ws/judge` verify HMAC-SHA256 role-bound `visionToken` (`3600 s` TTL); internal `/api/vision/*`, `/api/location/*`, and `/ws/agent` require `VISION_INTERNAL_SECRET` (`hmac.compare_digest`). |
| **RAM-Only Vision & Coordinates** | Camera JPEGs expire after `3 s` in `VisionService` and are never saved to disk or DB. GPS fixes expire after `60 s` in `LocationService`; coordinates are never returned to the voice LLM or written to SQLite `events`. |
| **Consent-First Memory & Location** | Both `memories` (`propose_memory` -> verbal/thumbs-up `save_memory`) and GPS tracking (`propose_location_consent` -> `enable_location`) default to disabled and require explicit user confirmation. |
| **Allowlisted URL & Anti-Injection Guard** | `opener.py` builds HTTPS links solely from `WEB_ALLOWLIST` templates, blocking IPs, `javascript:`/`data:`/`file:`, embedded credentials, and URL shorteners (`bit.ly`, `tinyurl.com`, `t.co`, etc.). Camera OCR text is never automatically opened. |
| **Known Scope Limitations** | Transport relies on standard HTTPS/WSS/WebRTC encryption from Vercel/Railway/LiveKit; the project does **not** claim HIPAA/SOC2 certification or end-to-end zero-knowledge encryption against model API providers (`Google Gemini`, `OpenStreetMap`, `Open-Meteo`). |

---

## 16. Healthcare and Accessibility Disclaimer

**BAYMAX is an informational wellness companion and an extra pair of eyes — NOT a medical device and NOT a certified mobility aid.**

- **Medical Care:** BAYMAX does not diagnose conditions, interpret prescriptions/doses, identify loose pills without printed packaging, or replace physicians, pharmacists, or emergency responders. On chest pain, stroke signs, breathing distress, overdose, severe injury, or self-harm cues, BAYMAX calls `flag_emergency()` and immediately instructs the user to contact local emergency services (`112` / `108` / helpline `Tele-MANAS 14416` by default config).
- **Navigation & Road Safety:** AI vision and GPS estimates can fail under glare, darkness, motion blur, occlusion, network lag, or indoor drift. BAYMAX **never** guarantees that crossing a road, stepping off a curb, walking a path, or eating food is safe, and does not replace a white cane, guide dog, human guide, or auditory/tactile judgement.
- **Alarms Limitation:** Browser-synthesized alarms ring **only while BAYMAX remains open in the foreground** (`"Keep BAYMAX open and plugged in for alarms to ring"`).

---

## 17. Performance Observations & Future Benchmarking

Only observations directly recorded in repository docs/code are listed below; synthetic latency or accuracy charts are intentionally omitted until a structured benchmark harness is run.

### Documented Engineering Thresholds & Observations
- **AuroraGL Auto-Degrade Budget ([`AuroraGL.tsx`](web/components/AuroraGL.tsx)):** Caps idle rendering at `~30 fps` (`33.3 ms`) and active speech rendering at `~60 fps` (`16.0 ms`) at `0.5x` scale (`DPR<=1.5`), progressively dropping to `0.35x` scale, fewer shader octaves, and CSS fallback if average frame duration exceeds **`24 ms` over `2000 ms`**.
- **Vision & Location Cadence Observed in Logs ([`docs/06`](docs/06-BUILD-PLAN.md), [`docs/08`](docs/08-VISION-AND-QUOTAS.md)):** Recorded single-run model timings (`gemini-3.5-flash-lite ~1.5 s`, `gemini-3.6-flash ~3.7 s` after `429` fallback from `gemini-3.8-flash`) and OSM Overpass fallback (`overpass.openstreetmap.fr` `1.28 s` over IPv4). Vision enforces a `15 s` HTTP timeout and `120 s` model cooldown on `429`/`503`/`504`.

### Future Benchmarking Plan (Metrics to Measure Formally)

| Benchmark Metric | Target Collection Method |
|---|---|
| **Voice Time-to-First-Audio (TTFA p50/p95)** | Aggregated `latency.metric` events across desktop & Android LTE/Wi-Fi sessions |
| **End-to-End `see()` / `GuardianLoop` Alert Latency** | Frame capture timestamp vs spoken `guide.alert` emission under Wi-Fi & 4G |
| **Android Mid-Range GPU Frame Rate** | Real-device Chrome DevTools `AuroraGL` frame times at 50% scale during speech |
| **Safety Filter Precision / Recall** | Expanded multilingual red-team evaluation across English, Hindi, and Hinglish prompts |

---

## 18. Roadmap

- **Completed (Verified in Repo):**
  - Audio-only LiveKit + Gemini Live multilingual voice pipeline + `lk.chat` fallback.
  - FastAPI `google-genai` Vision pipeline (`/ws/vision`, `baymax.vision` DataChannel fallback, `GuardianManager`, 6 structured Pydantic vision tasks, EN + Hindi/Hinglish `safety_filter.py`).
  - Consent-first RAM-only `LocationService` (OSM Nominatim/Overpass + Google Places option + Open-Meteo + relative clock/compass directions).
  - SQLite WAL persistence & `5 s` unified scheduler (`alarms`, `schedule_items`, `tasks`, `water_logs`, `reminders`, `memories`, `mood_logs`, `events`).
  - `AuroraGL` shader UI, Night/Light glass tokens, compact responsive `CalendarDock`, auto-hiding `GlassPanel`, local `CameraTile`, `WebOpenerCard`, `YouTubePlayerCard` with ducking, `/judge` console, MediaPipe gestures, and Railway + Vercel deployment manifests.
- **In Progress (Physical Hardware Verification):**
  - Executing the physical **Android Chrome Device Checklist** (`docs/06-BUILD-PLAN.md`: live `deviceorientationabsolute`, 5-minute black-screen Wake Lock guide test, real `AuroraGL >=50 fps` check, Wi-Fi-to-cellular reconnect, and post-deploy Railway laptop-off test ladder).
- **Future Improvements:**
  - Formal reproducible latency & GPU benchmark harness + CI workflow (`.github/workflows`).
  - Web Push notifications for closed-tab alarm reliability.
  - Optional read-only `.ics` calendar import and screenshot assets in `docs/assets/`.

---

## 19. Contributing

1. **Fork** the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-change
   ```
2. **Follow the repository contracts:** update `docs/01–09` alongside behavioral changes (`AGENTS.md`), keep API keys server-side, and never weaken `safety_filter.py` or RAM-only privacy guarantees.
3. **Verify before opening a PR:**
   ```bash
   # Backend checks
   cd backend
   uv run pytest -q
   uv run ruff check .

   # Frontend checks
   cd ../web
   npx tsc --noEmit
   npm run lint
   npm run build
   ```
4. Open a **Pull Request** describing your changes, test output, and any doc updates.

---

## 20. License & Acknowledgements

### License
No `LICENSE` file is currently present in this repository — **software licensing is yet to be specified.** Contact the repository owner before redistributing or deploying commercially.

### Acknowledgements
- **[LiveKit](https://livekit.io/) & LiveKit Agents (`livekit-agents[google]`)** — low-latency WebRTC audio, DataChannels, and RPC orchestration.
- **[Google Gemini (`google-genai` & Gemini Live)](https://ai.google.dev/)** — conversational voice and structured vision understanding.
- **[Next.js](https://nextjs.org/), [FastAPI](https://fastapi.tiangolo.com/), & [Tailwind CSS](https://tailwindcss.com/)** — frontend/backend runtime and glass styling.
- **[MediaPipe Tasks Vision](https://developers.google.com/mediapipe)** — on-device WASM hand gesture recognition.
- **[OpenStreetMap](https://www.openstreetmap.org/) (Nominatim & Overpass), [Open-Meteo](https://open-meteo.com/), & [YouTube Data API v3 / IFrame Player](https://developers.google.com/youtube)** — open location, weather, and embeddable video integrations.

---

<div align="center">

**"Software shouldn't demand your eyes or your hands before it can care for you — talk to it, show it your world, and let the interface stay out of the way."**

*BAYMAX — Built with FastAPI, LiveKit, Gemini, Next.js & WebGL.*

</div>
