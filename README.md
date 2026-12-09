# BAYMAX

> **A friendly AI that listens, looks, and looks after you.**
> The best interface is none: you talk to it, show it things, and gesture at it. The only thing on screen is an orb.

Built for the **Human-AI Interaction** challenge: *rethink the interface between humans and software — go beyond buttons, forms and text boxes.*

## Two surfaces, one BAYMAX
| Surface | Route | Purpose |
|---|---|---|
| **Android Phone (primary product)** | `/` | Full-screen orb + optional black power-save screen. Voice, wearable camera, heading, haptics, consent-based location. |
| **Laptop (behind the glass)** | `/judge` | Observer-only. Mirrors the orb and shows live transcript, tool calls, today's state, vision thumbnail/alerts, latency, pairing QR. |

## What it does
- **Voice** — real-time, interruptible conversation in English, Hindi and Hinglish (audio-only LiveKit + Gemini Live).
- **Vision** — "what is this?", "read this label", "what's on my plate?", indoor obstacle guiding (`start_guiding`), and advisory-only crossing descriptions (`assess_crossing`).
- **Location & Weather (consent-first)** — "where am I?", "what pharmacy is nearby?", and context-aware suggestions (OpenStreetMap Nominatim/Overpass + Open-Meteo).
- **Gesture** — raised palm = stop talking, thumbs-up = yes, wave = wake.
- **Care tools by voice** — water tracking, reminders, emotional check-ins, daily summary, consent-based memory.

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

1. **Option A — Deploy `backend/` as one container (Render / Railway / Fly.io):**
   - Use [render.yaml](render.yaml) or [backend/Dockerfile](backend/Dockerfile) (runs `start_cloud.py`, launching both FastAPI on `$PORT` and `baymax.agent.worker start`).
   - Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `GOOGLE_API_KEY` on that container.
   - In your Vercel project settings, set `NEXT_PUBLIC_BACKEND_URL=https://<your-backend-host>` and redeploy so REST + WebSockets (`/api/*`, `/ws/*`) talk directly to the persistent container.
2. **Option B — Host the agent directly on LiveKit Cloud:**
   - Install LiveKit CLI (`winget install LiveKit.LiveKitCLI`), run `lk cloud auth`, then from `backend/` run `lk agent create` using [backend/Dockerfile](backend/Dockerfile) and push your `.env` secrets (`lk agent update-secrets`). The container runs both FastAPI (localhost) and `baymax.agent.worker start`, while Vercel's frontend connects over LiveKit Cloud + DataChannel vision/location fallback.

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
