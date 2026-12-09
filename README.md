# BAYMAX

> **A friendly AI that listens, looks, and looks after you.**
> The best interface is none: you talk to it, show it things, and gesture at it. The only thing on screen is an orb.

Built for the **Human-AI Interaction** challenge: *rethink the interface between humans and software — go beyond buttons, forms and text boxes.*

## Two surfaces, one BAYMAX
| Surface | Route | Purpose |
|---|---|---|
| **Android Phone (primary product)** | `/` | Full-screen Night/Light Aurora orb, auto-hiding glass sheets (Alarms, Schedule, Tasks), top-right glass camera tile while streaming, optional black power-save screen. Voice, wearable camera, heading, haptics, consent-based location. |
| **Laptop (behind the glass)** | `/judge` | Observer-only. Mirrors the orb and shows live transcript, tool calls, today's state, vision thumbnail/alerts, latency, pairing QR. |

## What it does
- **Voice** — real-time, interruptible conversation in English, Hindi and Hinglish (audio-only LiveKit + Gemini Live).
- **Vision** — "what is this?", "read this label", "what's on my plate?", indoor obstacle guiding (`start_guiding`), and advisory-only crossing descriptions (`assess_crossing`).
- **Location & Weather (consent-first)** — "where am I?", "what pharmacy is nearby?", and context-aware suggestions (OpenStreetMap Nominatim/Overpass + Open-Meteo).
- **Gesture** — raised palm = stop talking, thumbs-up = yes, wave = wake.
- **Care & productivity tools by voice** — water tracking, reminders (spoken nudge), **foreground alarms** (rising WebAudio chime + vibrate + snooze/dismiss by voice, tap, or gesture), schedule events with overlap warnings, prioritized tasks, emotional check-ins, daily summary, consent-based memory, and voice dark/light theme switching.
- **UI & Media (`AuroraGL`, Calendar Dock, Safe Web & YouTube):**
  - Full-viewport WebGL domain-warped fbm `AuroraGL` (50% scale, capped `DPR<=1.5`, auto-degrades to CSS `Aurora`, off in guide/power-save).
  - Responsive glass Calendar Dock (`340 px` desktop sidebar, `72 px` tablet rail, phone left edge-handle swipe drawer) with month dots, today's agenda + now-marker, checkable tasks, alarms, and water bar.
  - Voice-triggered allowlisted website opener (`open_site` with two-step user-tap opening due to browser popup security; opening an external tab backgrounds BAYMAX and pauses mic/camera) + official YouTube Data API v3 + IFrame Player (`play_video`, `media_control` with audio ducking while speaking — **headphones recommended** to prevent echo into the mic; both disabled while guide mode is active).
  > **Alarm honesty:** Alarms ring **only while BAYMAX stays open in the foreground** — keep BAYMAX open and plugged in for alarms to ring.

## Android Chrome Setup (Primary Device)
1. **Use HTTPS:** Expose the local web+WS proxy via `cloudflared tunnel --url http://localhost:3000` (or deploy with persistent backend).
2. **Chrome Battery:** Set Android **App info → Chrome → Battery → Unrestricted** so audio/mic stay stable.
3. **Disable Data Saver:** Turn off Chrome Lite/Data Saver so WebSockets (`/ws/vision`) and WebRTC audio are not throttled.
4. **Fullscreen App Mode:** Open `/` in Chrome → **⋮ → Add to Home screen** for distraction-free fullscreen use.
5. **Power & Screen:** Keep the phone plugged into a power bank when guiding; use the black power-save screen (double-tap) while keeping the screen ON (browsers pause camera/mic/GPS if the screen turns off or Chrome is backgrounded).
6. **TalkBack:** Tested with Android TalkBack on — the entire screen is the primary tap target; no feature requires tapping a small control.

## Quickstart
Prerequisites: Python 3.11+, [uv](https://docs.astral.sh/uv/), Node 20+, a LiveKit Cloud project, a Gemini API key, `cloudflared` (phone HTTPS).

```powershell
copy .env.example .env            # fill in keys (see docs/02-ARCHITECTURE.md)
cd backend; uv sync
cd ..
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
# Terminal 4 (phone HTTPS/WSS):
cloudflared tunnel --url http://localhost:3000
```
Open `http://localhost:3000/judge` on the laptop, scan the QR with the Android phone, tap anywhere on screen.

## Always-On Cloud Deployment (No Laptop Needed)
Vercel hosts only stateless HTTP routes/pages — it cannot keep the `livekit-agents` worker connected to LiveKit Cloud or hold persistent WebSockets (`/ws/vision`, `/ws/judge`). To make your deployed URL answer voice, vision, and location 24/7 with your laptop powered off:

### Primary: Railway (`backend/railway.json` + `backend/Dockerfile`) + Vercel (`web/`)
1. **Create Service:** In Railway, deploy from your GitHub repo and set **Root Directory = `backend`** (Railway auto-detects [backend/railway.json](backend/railway.json) and [backend/Dockerfile](backend/Dockerfile), running `start_cloud.py` which binds FastAPI to `0.0.0.0:$PORT` and runs `baymax.agent.worker start`).
2. **Add Volume:** Attach a Railway persistent volume mounted at **`/data`**. When `/data` exists, `BAYMAX_DB_PATH` automatically defaults to `/data/baymax.db` and creates parent directories.
3. **Set Variables:** `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `GOOGLE_API_KEY`, `VISION_INTERNAL_SECRET`, `FRONTEND_ORIGIN` (`https://<your-vercel-domain>`), `BAYMAX_TZ` (`Asia/Kolkata`), `LOCATION_PROVIDER=osm`, `NOMINATIM_USER_AGENT` (`BAYMAX-Companion/0.2 (https://github.com/meowd1/BAYMAX)`), and optional `YOUTUBE_API_KEY` + `WEB_ALLOWLIST` + `MEDIA_DUCK_LEVEL=20` (**keep `YOUTUBE_API_KEY` in Railway only, never in Vercel/frontend env vars**).
4. **Region & Domain:** Pick the Railway region closest to your LiveKit Cloud region (e.g. `asia-southeast1` Singapore for India South / APAC), confirm **Healthcheck Path = `/api/health`**, and generate a public Railway domain (`https://<service>.up.railway.app`).
5. **Connect Vercel Frontend:** In Vercel Project Settings → Environment Variables, set `NEXT_PUBLIC_BACKEND_URL=https://<your-railway-domain>` and redeploy so REST (`/api/*`) and WebSockets (`/ws/*`) hit Railway directly.

**Railway Cost Notes:**
- **Trial:** `$5` one-time credit for `30 days` (no card required; stops once credit or 30 days ends).
- **Free:** `$0/month` + `$1` usage credit/month, **services sleep when idle** (not suitable for 24/7 always-on voice dispatch).
- **Hobby:** `$5/month` (includes `$5/month` usage credit; **always-on**, billed per usage only above `$5`).

### Post-Deploy Test Ladder (Laptop Completely OFF)
1. Stop all local dev servers / close laptop, then open `https://<your-railway-domain>/api/health` on your phone → verify `ok: true`, `worker: "running"`, and zero secret values exposed.
2. Open `https://<your-vercel-domain>/judge` on a second screen → verify `/api/session`, QR code, and `/ws/judge` status stay connected.
3. Scan/open `/` on Android Chrome → tap once → verify connected earcon, mic waveform, and voice greeting.
4. Ask `"what's in front of me?"` → verify rear camera streams via `/ws/vision` and Gemini describes the scene.
5. Ask `"where am I?"` → confirm consent (`"yes"` or thumbs-up) → verify approximate area + GPS caveat; say `"stop using my location"` → verify location clears.
6. Run P0 care regression: `"I drank a glass of water"`, set a reminder, `"what's my day looking like?"`, and interrupt BAYMAX mid-sentence.

### Secondary Cloud Options
- **Render (secondary):** [render.yaml](render.yaml) (Docker runtime running `backend/Dockerfile`).
- **LiveKit Cloud Agents (alternative):** From `backend/`, run `lk agent create` using [backend/Dockerfile](backend/Dockerfile) and push secrets via `lk agent update-secrets`.

## Docs
| File | Contents |
|---|---|
| `AGENTS.md` | Rules for the coding agent |
| `docs/01-PRODUCT.md` | Vision, users, scope, priorities |
| `docs/02-ARCHITECTURE.md` | System design, tech choices, location/weather architecture |
| `docs/03-PROTOCOL.md` | Events, WS, RPC, REST, DB schema, agent & location tools |
| `docs/04-PERSONA-AND-SAFETY.md` | Persona, system prompt, binding safety policy, red-team tests |
| `docs/05-UX-AND-ORB.md` | Orb spec, Android UX, haptics, gestures, judge view |
| `docs/06-BUILD-PLAN.md` | Phased plan with gates, checklists, and Android checklist |
| `docs/07-DEMO-AND-RISKS.md` | Demo script, backup plan, risks, judge Q&A |
| `docs/08-VISION-AND-QUOTAS.md` | Gemini vision, OSM/Open-Meteo/Google Places policies & quotas |
| `docs/09-ACCESSIBILITY-AND-SAFETY-TESTS.md` | Wearable accessibility & safety red-team verification |

## Disclaimer
BAYMAX is a wellness companion and an extra pair of eyes — not a medical device, not a replacement for your cane or guide, and never certifies crossing, path, or location safety.
