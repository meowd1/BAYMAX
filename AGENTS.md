# AGENTS.md — BAYMAX build rules (read this first, every session)

You are the lead engineer on **BAYMAX v2 "Eyes"**, a solo-built hackathon project (budget: 12–24 h).
BAYMAX is a voice-first, wearable-camera-aware, gesture-aware wellness companion and accessibility assistant for blind/low-vision users whose interface is an animated white orb (with optional black power-save screen).
Hackathon theme: **Human-AI Interaction — go beyond buttons, forms and text boxes.**

## Read in this order before writing code
1. `README.md`
2. `docs/01-PRODUCT.md` — what and why
3. `docs/02-ARCHITECTURE.md` — how it fits together (audio-only LiveKit + Gemini Live voice + `google-genai` vision)
4. `docs/03-PROTOCOL.md` — events, WS, RPC, REST, DB schema, agent tools, vision schemas (binding contracts)
5. `docs/04-PERSONA-AND-SAFETY.md` — persona, system prompt, 9-point safety contract, forbidden-phrase filter (binding)
6. `docs/05-UX-AND-ORB.md` — visual, accessibility-first, and interaction spec
7. `docs/06-BUILD-PLAN.md` — phases, gates, checklists (you work from this)
8. `docs/07-DEMO-AND-RISKS.md` — demo script, risks, Q&A
9. `docs/08-VISION-AND-QUOTAS.md` — `google-genai` verification, free-tier quotas, frame budgeting
10. `docs/09-ACCESSIBILITY-AND-SAFETY-TESTS.md` — wearable accessibility & safety red-team verification

## Non-negotiable rules
1. **Docs are the source of truth.** If you change behaviour, update the doc in the same change. Log any deviation under "Deviations" in `docs/06-BUILD-PLAN.md`.
2. **Phase gates.** Work phase by phase (`docs/06`). Do not start a phase until the previous gate passes. P0 reliability beats P1/P2 features. Never sacrifice the voice loop for polish.
3. **Verify before using any SDK.** LiveKit, Gemini Live, `google-genai`, and MediaPipe APIs change quickly. Check current docs and installed package versions. Do not trust memory for signatures, model names, or parameter names. Record verified differences in `docs/06-BUILD-PLAN.md`.
4. **No fakes.** Never hardcode tool results, canned AI replies, or mock/fake vision results outside clearly labelled test fixtures. Stubs must be clearly named `*_stub`, off by default, and listed in `docs/06-BUILD-PLAN.md`.
5. **Secrets stay server-side.** API keys, `VISION_INTERNAL_SECRET`, and LiveKit secrets only in backend `.env`. Nothing secret in `NEXT_PUBLIC_*`. Never commit `.env`.
6. **Safety is binding.** `docs/04-PERSONA-AND-SAFETY.md` defines the 9-point safety contract: crossing describe-and-decline + regex filter, degraded-input stop-and-wait, hazard clock/steps, food/medicine disclaimers, emergency handling, no-diagnosis, no-dosing, and consent-based memory. The system prompt and `safety_filter.py` must enforce it.
7. **Hosted AI only & strict service split.** Do not run models locally (except browser MediaPipe gestures). LiveKit is **AUDIO ONLY** (plus data channel/RPC). Gemini Live via LiveKit Google plugin = voice brain. Gemini vision (`GEMINI_VISION_MODEL`, default `gemini-3.8-flash`) via `google-genai` in FastAPI = all image/video understanding.
8. **Orb-only interface on the phone.** No menus, tabs, forms, dashboards, or visible chat UI on the primary surface. Whole screen is the tap target and orb (plus optional black power-save screen and tiny keyboard fallback icon). Dashboards belong only in `/judge`.
9. **Handle failure visibly and audibly.** Every async path needs loading, error, permission-denied, quota/429, and disconnected states with the orb, captions, and earcons/speech expressing them (`docs/05`).
10. **Debug real errors.** Read logs and stack traces; reproduce; fix the cause. No blind rewrites.
11. **Minimal dependencies.** Prefer stdlib and what is listed in `docs/02`. Justify anything new in one line in the PR/commit message.
12. **Original design only.** No Disney/Baymax assets, silhouettes, chest-port, or connecting-line-between-eyes. Orb + two black ovals only.

## Stack (pinned at install time; commit lockfiles)
- Frontend: Next.js (App Router) + TypeScript + Tailwind, `livekit-client`, `@livekit/components-react`, `@mediapipe/tasks-vision`, `qrcode.react`
- Backend: Python 3.11+, FastAPI, `livekit-agents[google]~=1.9`, `livekit-api`, `google-genai`, `pillow` (for thumbnails/resize if needed), stdlib `sqlite3` (WAL)
- Realtime audio/data: LiveKit Cloud (WebRTC audio-only + data channel + RPC)
- Realtime vision ingest/stream: FastAPI WebSockets (`/ws/vision`, `/ws/agent`, `/ws/judge`)
- Models: Voice brain = `GEMINI_MODEL` (`gemini-3.8-live`); Eyes = `GEMINI_VISION_MODEL` (`gemini-3.8-flash`)

## Repo layout
```
backend/baymax/{core,vision,api,agent}/   web/{app,components,lib}   docs/   scripts/
```
Details in `docs/02-ARCHITECTURE.md`.

## Commands
```
# backend (from backend/)
uv sync
uv run uvicorn baymax.api.main:app --port 8000 --reload
uv run python -m baymax.agent.worker console
uv run python -m baymax.agent.worker dev
uv run pytest -q
# frontend (from web/)
npm install && npm run dev        # demo: npm run build && npm run start
# phone HTTPS (from repo root)
cloudflared tunnel --url http://localhost:3000
```

## Code style
- Python: type hints, `ruff`, async where LiveKit/FastAPI/GenAI APIs are async, small modules, no global mutable state except the DB path and in-RAM latest-frame vision store. Services in `core/` and `vision/` are unit-tested; agent tools are thin wrappers.
- TypeScript: strict mode, no `any` in protocol types (`web/lib/protocol.ts` mirrors `docs/03`), hooks for side effects, components stay presentational.
- Every tool call, guide transition, and safety alert emits a protocol event (`docs/03`) so `/judge` can show it.

## Working agreement
After each phase, reply with: **Done / Broken / Next**, update checkboxes in `docs/06`, and give exact commands to test. Make reasonable decisions without asking; ask only if an essential decision cannot be inferred.
