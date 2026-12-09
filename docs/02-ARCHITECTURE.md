# 02 — Architecture

## 1. System overview (BAYMAX v2 "Eyes" — strict service split)
```mermaid
flowchart LR
  subgraph Phone["Phone — /  (wearable/handheld stand-in)"]
    O[Orb UI + Earcons + Haptics + WakeLock]
    M[Mic]
    C[Camera: JPEG <=768px via useFrameStream]
    G[MediaPipe gestures, local when stream off]
  end
  subgraph Laptop["Laptop — /judge (observer only)"]
    J[Orb mirror + feed + thumbnail + hazards/alerts + QR]
  end
  subgraph LK["LiveKit Cloud (AUDIO + DATA ONLY)"]
    R[(Room: bx-XXXX)]
  end
  subgraph Server["Our backend (one machine)"]
    A[LiveKit Agent worker<br/>Gemini Live voice brain]
    F[FastAPI<br/>tokens, state, /ws/vision, /ws/agent, /ws/judge]
    V[VisionService + GuardianLoop<br/>google-genai + safety_filter]
    D[(SQLite WAL)]
  end
  GL[Gemini Live API]
  GV[Gemini Vision API<br/>gemini-3.8-flash]

  M -->|WebRTC audio ONLY| R
  O <-->|data channel + RPC vision.stream| R
  C -->|WS /ws/vision binary JPEG <=1fps| F
  F --> V
  V -->|generate_content JSON| GV
  V -->|WS /ws/agent alerts| A
  F -->|WS /ws/judge <=320px thumb + JSON| J
  J -->|LiveKit subscribe audio/data only| R
  R <--> A
  A <-->|realtime audio| GL
  A -->|tools & /api/vision/analyze| F
  A -->|care tools| D
  F --> D
```

**Core idea:** LiveKit handles **audio + lightweight data/RPC only** (staying well within the free Build plan). FastAPI owns **all vision**: receiving JPEG frames over `/ws/vision`, running `VisionService` + `GuardianLoop` via `google-genai`, filtering every output through `safety_filter`, pushing real-time alerts to the agent over `/ws/agent`, and streaming `<=320 px` thumbnails + analysis JSON to `/judge` over `/ws/judge`.

## 2. Technology decisions
| Concern | Decision | Why | Fallback |
|---|---|---|---|
| Realtime audio transport | LiveKit Cloud (WebRTC **audio + data/RPC only**) | Low latency voice, interruption, data channel, RPC; **no LiveKit video** | — |
| Agent framework | LiveKit Agents (Python) `livekit-agents[google]~=1.9` | Native Gemini Live voice plugin + `@function_tool` + RPC | — |
| Voice brain model | `gemini-3.8-live` via LiveKit Google plugin | Audio in/out, tool calls, multilingual EN/HI/Hinglish | `gemini-2.5-flash-native-audio-preview-12-2025` |
| Vision "eyes" SDK & model | `google-genai` (`client.aio.models.generate_content`) with `GEMINI_VISION_MODEL=gemini-3.8-flash` | Official SDK, structured JSON via `response_schema`, verified free tier (details in `docs/08`) | Swappable via `GEMINI_VISION_MODEL` env (e.g. `gemini-2.5-flash`) |
| Vision transport | FastAPI WebSockets (`/ws/vision`, `/ws/agent`, `/ws/judge`) | Keeps video completely off LiveKit; allows client-side diffing, adaptive FPS, RAM-only 3 s TTL, and judge thumbnails | HTTP `POST /api/vision/analyze` fallback for single frame |
| Backend API | FastAPI + Uvicorn | REST tokens/state + WebSockets + `VisionService` + `GuardianLoop` | — |
| DB | SQLite (WAL), stdlib `sqlite3` | Zero setup; agent and API share one file; **no images ever stored** | — |
| Frontend | Next.js App Router + TS + Tailwind | Fast; single-origin HTTPS via `cloudflared` + proxy | — |
| Gestures | MediaPipe Tasks Vision GestureRecognizer in browser | Local only; runs when vision stream is off | Tap / voice only |
| Orb & accessibility | DOM/SVG/CSS + `requestAnimationFrame` + Web Audio earcons + Vibration + WakeLock + Black screen | 60 fps, zero WebGL, accessible with TalkBack/VoiceOver | — |
| Hosting (demo) | Local FastAPI (`:8000`) + Next.js (`:3000`) with single-origin HTTP+WS proxy for `cloudflared`; Vercel Services (`vercel.json`: `backend` FastAPI `main:app` + `web` Next.js) | One HTTPS+WSS origin (`wss://.../ws/*`, `https://.../api/*`), no CORS; note persistent `baymax.agent.worker` runs separately outside Vercel Functions | Render/Fly for stateful single-node FastAPI + worker |

## 3. Repository layout
```
baymax/
├─ AGENTS.md  README.md  .env.example
├─ docs/                    01-PRODUCT .. 09-ACCESSIBILITY-AND-SAFETY-TESTS
├─ scripts/                 fetch-mediapipe-assets.sh, reset-demo.sh
├─ backend/
│  ├─ pyproject.toml        (uv)
│  └─ baymax/
│     ├─ config.py          env -> typed settings
│     ├─ core/              PURE logic, unit-tested
│     │  ├─ db.py  water.py  reminders.py  memory.py  mood.py  summary.py  events_log.py
│     ├─ vision/            Gemini vision eyes, GuardianLoop, safety filter
│     │  ├─ schemas.py      Pydantic schemas (hazards, crossing, food, describe, read_text, medicine)
│     │  ├─ safety_filter.py forbidden-phrase regex filter + safe replacements
│     │  ├─ service.py      in-RAM frame store (3 s TTL), google-genai calls, RPM cap
│     │  └─ guardian.py     per-room GuardianLoop (1.5 s cadence, dedupe, 4 s alert cooldown, 10 s degraded repeat)
│     ├─ api/
│     │  ├─ main.py         FastAPI app + WS mounts
│     │  ├─ tokens.py       LiveKit JWTs (audio/data only) + pairing codes + WS token verification
│     │  ├─ routes_state.py /api/session, /api/token, /api/state/today
│     │  └─ routes_vision.py /ws/vision, /ws/agent, /ws/judge, /api/vision/analyze
│     └─ agent/
│        ├─ worker.py       AgentServer + entrypoint + /ws/agent client + audio-only RoomOptions
│        ├─ baymax_agent.py Agent subclass + see/start_guiding/stop_guiding/assess_crossing + care tools
│        ├─ prompts.py      system prompt (verbatim from docs/04)
│        ├─ events.py       publish_event(), envelope, seq counter
│        └─ reminders_loop.py
├─ backend/tests/
└─ web/
   ├─ next.config.ts
   ├─ server.mjs            HTTP + WebSocket proxy (:3000 -> FastAPI :8000 for /api/* and /ws/*)
   ├─ public/models/gesture_recognizer.task   public/mediapipe/
   ├─ app/page.tsx          phone/primary orb + accessibility surface
   ├─ app/judge/page.tsx    observer surface
   ├─ components/           Orb.tsx, OrbEyes.tsx, WaterRing.tsx, KeyboardFallback.tsx,
   │                         judge/{Feed,TodayState,SeenFrame,Latency,PairingQR}.tsx
   └─ lib/                  protocol.ts, useBaymax.ts, useFrameStream.ts, useEarcons.ts, useGestures.ts, useAudioLevel.ts, api.ts
```

## 4. Process topology (dev and demo)
1. `uvicorn baymax.api.main:app --port 8000` — FastAPI REST + `/ws/vision`, `/ws/agent`, `/ws/judge` + `GuardianLoop`
2. `python -m baymax.agent.worker dev` — audio-only LiveKit agent worker (`BAYMAX_AGENT_NAME`) + `/ws/agent` WS listener
3. `node server.mjs` (or `npm run dev` on `:3000`) — Next.js + `/api/*` & `/ws/*` proxy to `:8000`
4. `cloudflared tunnel --url http://localhost:3000` — single HTTPS+WSS public origin for phone

## 5. Key flows

### 5.1 Pairing and connect (audio-only LiveKit)
1. Laptop `/judge` → `POST /api/session` → `{room, pairCode, phoneUrl, judgeToken, visionToken}`. Connects to LiveKit (subscribe-only, no video) and `WS /ws/judge?room=&token=`.
2. Phone opens `phoneUrl` → taps screen (whole screen = orb) → unlocks audio playback, mic permission, optional Wake Lock, and earcons.
3. Phone → `POST /api/token {room, pairCode, role:"phone"}` → returns `{token, livekitUrl, visionToken}` (token dispatches agent `BAYMAX_AGENT_NAME`, or explicit dispatch if room exists).
4. Phone joins LiveKit (mic audio + data channel only, **no video track**). Agent binds explicitly to `phone-*` (`RoomOptions(video_input=False, audio_input=True, text_input=True, participant_identity=...)`) and opens `WS /ws/agent?room=&secret=` to FastAPI.

### 5.2 On-demand vision (`see`)
User: "What is this?" / "Read this" / "What's on my plate?" / "What medicine is this?" → agent calls `see(task, question?)`:
1. Agent calls RPC `vision.stream {on:true, facing:"rear", fps:1}` on phone (if stream is not already active) and waits briefly for a fresh frame (<= 3 s old).
2. Agent calls `POST /api/vision/analyze` `{room, task, question}` with `X-Baymax-Secret` (or localhost).
3. `VisionService` runs `gemini-3.8-flash` (`google-genai`) with the task-specific Pydantic schema, runs `safety_filter`, updates `/ws/judge` (`vision.analysis`), and returns the structured JSON.
4. Agent speaks the answer following `docs/04` rules (food clock positions + disclaimer, medicine label + doctor/pharmacist reminder). If the stream was started just for `see`, turns it off unless guide mode is active.

### 5.3 Guide mode (`start_guiding` / `stop_guiding` + `GuardianLoop`)
1. User: "Guide me" → `start_guiding()` → RPC `vision.stream {on:true, facing:"rear", fps:1}` + starts `GuardianLoop` for the room + emits `guide.state {active:true}` + speaks once: *"I'm an extra pair of eyes, not a replacement for your cane or guide."*
2. Phone `useFrameStream` sends changed JPEG frames (`<=768 px`, quality `~0.7`) over `/ws/vision`.
3. `GuardianLoop` runs at most every `VISION_ANALYSIS_MIN_INTERVAL_MS` (`1500 ms`), skips unchanged frames, checks staleness (>3 s without fresh frame or `scene_quality != ok`), filters output with `safety_filter`, dedupes against last alert, enforces `GUIDE_ALERT_COOLDOWN_MS` (`4000 ms`) unless `urgency == "stop"`, and sends alerts to `/ws/agent`.
4. Agent receives alert over `/ws/agent` (discards if `captured_at` > 3 s old): if `urgency == "stop"`, calls `session.interrupt()` first, then calls `session.generate_reply(...)` in the user's language.

### 5.4 Crossing assist (`assess_crossing`)
User: "What's at this crossing?" / "Is it safe to cross?" → `assess_crossing()`:
1. Runs `crossing_scene` schema via `VisionService`.
2. Passes result through `safety_filter` (blocks all forbidden phrases).
3. Speaks ONLY markings, pedestrian signal state (if visible), vehicles (type, side, approaching/unknown), and ALWAYS appends: *"I can't judge whether it is safe. Please use your cane or guide, listen carefully, or ask someone nearby."*

## 6. Security, privacy, and quotas
- Secrets only in backend `.env` (`GOOGLE_API_KEY`, `LIVEKIT_*`, `VISION_INTERNAL_SECRET`).
- Images are **never** written to disk or sent over LiveKit; only latest frame in RAM (discarded after 3 s) and `<=320 px` judge thumbnails in memory.
- Only `guide.state` and `urgency == "stop"` alert summaries are logged to SQLite `events` (never images).
- Free-tier rate limits and RPM caps are documented in `docs/08-VISION-AND-QUOTAS.md`.
