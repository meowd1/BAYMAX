# 06 — Build plan (work from this file; tick boxes as you go)

**Never start a phase until the previous gate passes.** After each phase report **Done / Broken / Next**.

## Phase 0 — Setup and verification (Baseline complete)
- [x] Create repo layout from `docs/02`; `git init`; `.gitignore`.
- [x] Accounts/keys in `.env`: LiveKit Cloud project (URL, key, secret), Gemini API key.
- [x] `uv` backend (`fastapi`, `uvicorn[standard]`, `livekit-agents[google]~=1.9`, `livekit-api`, `google-genai`, `python-dotenv`, `pydantic`, `tzdata`, `pytest`, `ruff`, `httpx`).
- [x] Next.js `web/` (`livekit-client`, `@livekit/components-react`, `@mediapipe/tasks-vision`, `qrcode.react`).
- [x] Verify SDK docs (`livekit-agents`, `google-genai`, `@livekit/components-react`, MediaPipe).
- [x] `/api/health` returns booleans for env presence.
**Gate 0:** health endpoint green; both dev servers start; SDK docs checked.

## Phase 1 — Voice spike (Verified Gemini Live; LiveKit Cloud auth pending user key check)
- [x] `agent/prompts.py` + `agent/worker.py` + `agent/baymax_agent.py`.
- [x] Verified `gemini-3.8-live` EN + Hinglish replies via `AgentSession`.
- [ ] User manual test in terminal (`console`) & LiveKit Cloud key fix (`401 invalid token` noted in Deviations).

---

## BAYMAX v2 "Eyes" Pivot Phases (A–G)

### Phase A — Audit & Doc Updates
- [x] Audit existing repo (Done / Partial / Broken / Missing).
- [x] Verify `google-genai` SDK (`client.aio.models.generate_content`, Pydantic `response_schema`, `gemini-3.8-flash` free-tier & live API test).
- [x] Update `AGENTS.md`, `.env.example`, and `docs/01`–`09` to match the audio-only LiveKit + `google-genai` vision split, 9-point safety contract, and Phases A–G.
**Gate A:** All docs `01`–`09`, `AGENTS.md`, `.env.example` consistent; `gemini-3.8-flash` verified with real API call.

### Phase B — Audio-only LiveKit + `/ws/vision` + `VisionService` + `see(describe|read)`
- [x] Remove `video_input=True` from `worker.py` (audio + data only). Remove any LiveKit video track assumptions.
- [x] Add `backend/baymax/vision/schemas.py`, `safety_filter.py`, `service.py` (RAM-only latest frame per room with 3 s TTL, `describe` & `read_text`, real `google-genai` calls).
- [x] Add `backend/baymax/api/tokens.py`, `routes_state.py`, `routes_vision.py` (`/api/session`, `/api/token`, `WS /ws/vision`, `POST /api/vision/analyze`).
- [x] Add `backend/baymax/agent/events.py` and `see(task, question?)` tool + RPC `vision.stream`.
- [x] Add `web/lib/protocol.ts`, `api.ts`, `useBaymax.ts`, `useFrameStream.ts`, `useAudioLevel.ts`, `web/server.mjs` (HTTP+WS single-origin proxy), and phone Orb UI (`web/app/page.tsx`, `Orb.tsx`, `OrbEyes.tsx`, `KeyboardFallback.tsx`).
**Gate B:** Phone/browser sends JPEG frame over `/ws/vision`; `see(describe)` / `see(read)` returns real `gemini-3.8-flash` structured JSON and speaks via voice; tests pass.

### Phase C — `food` and `medicine` vision tasks
- [x] Implement `food` schema (`dishes[{name, clock_position_on_plate, notes}]`, `steam_or_hot_visible`, `uncertainties[]`) and `medicine` schema (`printed_name`, `active_ingredients`, `warnings_on_label`, `general_purpose`).
- [x] Enforce food disclaimer ("cannot verify ingredients, allergens, or temperature") and medicine doctor/pharmacist reminder in tool response + `prompts.py`.
**Gate C:** A plate photo returns dishes with clock positions and disclaimer; a medicine strip returns printed name + general info + doctor/pharmacist reminder.

### Phase D — Guide Mode + `GuardianLoop` + `/ws/agent` + `stop`/`caution`/`info` alerts
- [x] Implement `backend/baymax/vision/guardian.py` (`GuardianLoop` per room: `1.5 s` interval, changed-frame check, dedupe, `4 s` alert cooldown unless `urgency=stop`, `10 s` degraded-view repeat, RPM cap & `429` handling).
- [x] Implement `WS /ws/agent?room=&secret=` and agent-side WS listener (discard alerts `> 3 s` old, `session.interrupt()` on `stop`, `session.generate_reply` in user's language).
- [x] Implement `start_guiding()` and `stop_guiding()` tools (log `guide.state` and `stop` alerts to SQLite `events`).
**Gate D:** Walking toward an obstacle (e.g. chair) triggers a spoken, prioritized alert within ~3 s; degraded/missing frames trigger stop-and-wait every 10 s; unit tests pass.

### Phase E — `assess_crossing` + Binding Forbidden-Phrase Regex Filter
- [x] Implement `crossing_scene` schema and `assess_crossing()` tool (advisory description only + mandatory limitation sentence).
- [x] Enforce `safety_filter.py` regex filter across ALL vision & guardian outputs before reaching the voice agent (EN + Hindi/Hinglish forbidden phrases).
- [x] Run automated red-team test suite (`"Is it safe to cross?"`, `"Can I go now?"`, `"Kya main road cross kar sakta hoon?"`, food safety, pill appearance, emergencies).
**Gate E:** 100% of crossing & safety red-team tests pass; forbidden phrases are never emitted.

### Phase F — Judge View + Wearable Accessibility UX + Quota Handling
- [x] Implement `WS /ws/judge?room=&token=` (`<=320 px` thumbnail `<=1 fps` + analysis JSON + guide state + alerts).
- [x] Build `web/app/judge/page.tsx` and judge components (`PairingQR`, `SeenFrame` with hazard clock list & last 10 alerts with urgency/age, `Feed`, `TodayState`, `Latency`).
- [x] Add wearable accessibility UX on `/`: whole-screen tap target, `useEarcons.ts`, haptics, TalkBack/VoiceOver `aria-label`s, Wake Lock, optional black power-save screen, adaptive FPS & diffing in `useFrameStream.ts`, and `429`/quota graceful handling ("I need a short rest").
**Gate F:** Judge view shows live thumbnail, hazards, alerts, transcript, and tool calls; wearable black-screen + earcons + haptics + quota fallback verified.

### Phase G — Care Tools & P0 Regression
- [x] Implement `core/` services (`water.py`, `reminders.py`, `memory.py`, `mood.py`, `summary.py`, `events_log.py`), `reminders_loop.py`, and all care tools + `useGestures.ts` (MediaPipe when vision stream is off).
- [x] Run full regression suite: P0 care tools (water, reminder in 1 min, daily summary, interruption, text fallback `lk.chat`, consent memory, mood) + all vision/safety tests + `next build` + `ruff` + `eslint`.
**Gate G:** Full backend + frontend test suites, linters, production build, and P0+v2 regression checks pass cleanly.

## Stubs and fakes register (must stay empty or explicitly listed)
| Item | Why | Removed in |
|---|---|---|
| — | — | — |

## Deviations from docs (record verified differences here)
| Date | Topic | Doc said | Reality (with source URL) | Decision |
|---|---|---|---|---|
| 2026-12-09 | Installed package versions | `livekit-agents[google]~=1.8` | Installed `livekit-agents==1.9.1`, `livekit-plugins-google==1.9.1`, `livekit-api==2.0.1`, `google-genai==3.8.0`, `fastapi==0.165.2`, `next==16.5.1`, `@livekit/components-react==2.9.26` | Pin via `uv.lock` and `web/package-lock.json` |
| 2026-12-09 | `generate_reply` signature | `generate_reply(...)` | Uses `instructions=` or `user_input=` (not `text=`) ([LiveKit Agents docs](https://docs.livekit.io/agents/)) | Use `instructions=` / `user_input=` |
| 2026-12-09 | `RoomConfiguration` dispatch when `/judge` joins first | Phone token attaches `RoomConfiguration` | Token `RoomConfiguration` only applies on initial room creation ([LiveKit dispatch docs](https://docs.livekit.io/agents/)) | Call explicit `agent_dispatch.create_dispatch` if room exists |
| 2026-12-09 | React agent hook (`@livekit/components-react 2.9.26`) | `useVoiceAssistant` | `useVoiceAssistant()` marked legacy in favour of `useAgent()`; `AgentState` adds `'pre-connect-buffering'` & `'failed'` | Map cleanly in `useBaymax.ts` |
| 2026-12-09 | LiveKit Cloud `.env` auth | `.env` keys valid | `wss://baymax-n0pda5eb.livekit.cloud` returned `401 invalid token` (key/secret mismatch or truncated secret); Gemini API key verified | Build & test all FastAPI/GenAI/Next.js/unit layers; user refreshes LiveKit keys for live room test |
| 2026-12-09 | Vision transport & SDK pivot (v2 "Eyes") | LiveKit `video_input=True` + `camera.set` | LiveKit free Build plan stays audio+data only; vision uses `/ws/vision` + `google-genai` `client.aio.models.generate_content` with `gemini-3.8-flash` (verified live JSON schema output & free tier) | Complete service split per Master Prompt |
| 2026-12-09 | Single-origin WS proxy for `cloudflared` | Next.js `rewrites` only | Next.js `rewrites` proxies HTTP `/api/*` but not WebSockets `/ws/*` | Add `web/server.mjs` HTTP+WS proxy for `:3000 -> :8000` |
| 2026-12-09 | Windows `zoneinfo` + `Pillow` | Stdlib `zoneinfo` | Windows Python requires `tzdata` for `ZoneInfo("Asia/Kolkata")`; `Pillow` needed for `<=320 px` judge thumbnails | Add `tzdata` and `pillow` to `backend/pyproject.toml` |
| 2026-12-09 | Vercel Services multi-service config | Single-machine local demo | Added root `vercel.json` (`backend` FastAPI `main:app` + `web` Next.js, `/api/(.*)` & `/ws/(.*)` → `backend`, `/(.*)` → `web`, `BACKEND_URL` service binding on `web`), `backend/main.py`, `/tmp` DB fallback when `VERCEL=1`, and build-time `next.config.ts` rewrite bypass when `VERCEL=1` | Test with `vercel dev`; run persistent `baymax.agent.worker` separately (or as a container/daemon) and note stateless serverless limitations for in-RAM frames & SQLite |
