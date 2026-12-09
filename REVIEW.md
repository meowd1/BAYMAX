# Reviewer Guide — Start Here (5 Minutes)

**BAYMAX** is a voice-first, wearable-camera-aware, consent-location-aware wellness companion and accessibility assistant designed primarily for Android Chrome (`/`), with an observer console (`/judge`).

> **Repo Diet Note:** Large recreatable MediaPipe binaries (`web/public/mediapipe/*` and `web/public/models/gesture_recognizer.task`) are excluded from git and automatically hydrated via [`scripts/fetch-mediapipe-assets.mjs`](scripts/fetch-mediapipe-assets.mjs) during `npm run dev` / `npm run build`.

---

## 1. Where Each Core Requirement Lives (Code & Tests)

| Feature / Safety Control | Primary Implementation | Automated Tests |
|---|---|---|
| **Multilingual Voice Worker & Tools** | [`backend/baymax/agent/worker.py`](backend/baymax/agent/worker.py), [`baymax_agent.py`](backend/baymax/agent/baymax_agent.py), [`prompts.py`](backend/baymax/agent/prompts.py) | [`test_prompts.py`](backend/tests/test_prompts.py), [`test_worker_alerts.py`](backend/tests/test_worker_alerts.py), [`test_agent_tools_and_coverage.py`](backend/tests/test_agent_tools_and_coverage.py) |
| **Vision Pipeline (`google-genai`, RAM `3 s` TTL)** | [`backend/baymax/vision/service.py`](backend/baymax/vision/service.py), [`schemas.py`](backend/baymax/vision/schemas.py) | [`test_vision_service.py`](backend/tests/test_vision_service.py), [`test_agent_tools_and_coverage.py`](backend/tests/test_agent_tools_and_coverage.py) |
| **Indoor Guiding (`GuardianManager`)** | [`backend/baymax/vision/guardian.py`](backend/baymax/vision/guardian.py), [`web/lib/useFrameStream.ts`](web/lib/useFrameStream.ts) | [`test_guardian.py`](backend/tests/test_guardian.py), [`web/tests/protocol_and_logic.test.ts`](web/tests/protocol_and_logic.test.ts) |
| **Binding Safety Regex Filter (EN + Hindi/Hinglish)** | [`backend/baymax/vision/safety_filter.py`](backend/baymax/vision/safety_filter.py) | [`test_safety_filter.py`](backend/tests/test_safety_filter.py), [`test_agent_tools_and_coverage.py`](backend/tests/test_agent_tools_and_coverage.py) |
| **Consent Location & Weather (RAM `60 s` TTL)** | [`backend/baymax/location/service.py`](backend/baymax/location/service.py), [`providers.py`](backend/baymax/location/providers.py), [`weather.py`](backend/baymax/location/weather.py), [`directions.py`](backend/baymax/location/directions.py) | [`test_location_service.py`](backend/tests/test_location_service.py), [`test_agent_tools_and_coverage.py`](backend/tests/test_agent_tools_and_coverage.py) |
| **Alarms, Schedule, Tasks, Care & Memory** | [`backend/baymax/core/`](backend/baymax/core/db.py), [`agent/reminders_loop.py`](backend/baymax/agent/reminders_loop.py) | [`test_core_care.py`](backend/tests/test_core_care.py), [`test_alarms_schedule_tasks.py`](backend/tests/test_alarms_schedule_tasks.py) |
| **Safe Website Opener & YouTube Player** | [`backend/baymax/web/opener.py`](backend/baymax/web/opener.py), [`youtube.py`](backend/baymax/web/youtube.py), [`WebOpenerCard.tsx`](web/components/WebOpenerCard.tsx), [`YouTubePlayerCard.tsx`](web/components/YouTubePlayerCard.tsx) | [`test_web_and_media.py`](backend/tests/test_web_and_media.py), [`test_agent_tools_and_coverage.py`](backend/tests/test_agent_tools_and_coverage.py) |
| **Auth, Rate Limiting & WS Security** | [`backend/baymax/api/tokens.py`](backend/baymax/api/tokens.py), [`rate_limit.py`](backend/baymax/api/rate_limit.py), [`routes_vision.py`](backend/baymax/api/routes_vision.py), [`web/next.config.ts`](web/next.config.ts) | [`test_api_routes.py`](backend/tests/test_api_routes.py), [`test_security_hardening.py`](backend/tests/test_security_hardening.py) |
| **Orb, `AuroraGL`, Dock, Panels & Accessibility** | [`web/app/page.tsx`](web/app/page.tsx), [`components/AuroraGL.tsx`](web/components/AuroraGL.tsx), [`components/dock/CalendarDock.tsx`](web/components/dock/CalendarDock.tsx), [`components/GlassPanel.tsx`](web/components/GlassPanel.tsx) | [`web/tests/components.test.tsx`](web/tests/components.test.tsx), [`web/tests/a11y.test.tsx`](web/tests/a11y.test.tsx) |

---

## 2. Quick Local Run (< 10 Commands)

```bash
cp .env.example .env            # Add LIVEKIT_* and GOOGLE_API_KEY
cd backend && uv sync && cd ..
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1   # or bash ./scripts/dev.sh
```

Run automated verification across the whole stack:

```bash
cd backend && uv run ruff check . && uv run ruff format --check . && uv run mypy baymax && uv run pytest -q
cd ../web && npm ci && npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
```

---

## 3. Quality, Security, Efficiency & Alignment Docs

- **[Quality Scorecard (`docs/QUALITY-SCORECARD.md`)](docs/QUALITY-SCORECARD.md)** — consolidated evaluation ledger across all six review criteria.
- **[Security Threat Model (`SECURITY.md`)](SECURITY.md)** — assets, trust boundaries, abuse mitigations, CSP `Report-Only` notes, audit summaries.
- **[Efficiency & Benchmarks (`docs/EFFICIENCY.md`)](docs/EFFICIENCY.md)** — measured RSS, frame/thumbnail budgets, endpoint latencies, Next.js static bundle sizes.
- **[Testing & Coverage (`docs/TESTING.md`)](docs/TESTING.md)** — suite breakdown, observed coverage, manual safety red-team checklist.
- **[Accessibility (`docs/ACCESSIBILITY.md`)](docs/ACCESSIBILITY.md)** — blind/low-vision UX rationale, `jsx-a11y` + `vitest-axe` results, manual TalkBack checklist.
- **[Problem Statement Alignment (`docs/PROBLEM-ALIGNMENT.md`)](docs/PROBLEM-ALIGNMENT.md)** — Human-AI Interaction theme mapping, design principles, and explicit limits.
- **[Contributing (`CONTRIBUTING.md`)](CONTRIBUTING.md)** — local setup, `make check` targets, complexity limits, and safety conventions.
- **Core Specs (`docs/01`–`09`):** [`01-PRODUCT`](docs/01-PRODUCT.md), [`02-ARCHITECTURE`](docs/02-ARCHITECTURE.md), [`03-PROTOCOL`](docs/03-PROTOCOL.md), [`04-PERSONA-AND-SAFETY`](docs/04-PERSONA-AND-SAFETY.md), [`05-UX-AND-ORB`](docs/05-UX-AND-ORB.md), [`06-BUILD-PLAN`](docs/06-BUILD-PLAN.md), [`07-DEMO-AND-RISKS`](docs/07-DEMO-AND-RISKS.md), [`08-VISION-AND-QUOTAS`](docs/08-VISION-AND-QUOTAS.md), [`09-ACCESSIBILITY-AND-SAFETY-TESTS`](docs/09-ACCESSIBILITY-AND-SAFETY-TESTS.md).
