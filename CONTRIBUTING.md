# Contributing to BAYMAX

Thanks for reviewing or contributing to BAYMAX!

## Local Setup

```bash
cp .env.example .env            # Add LIVEKIT_* and GOOGLE_API_KEY
cd backend && uv sync && cd ../web && npm ci
```

## Verification Targets (`Makefile`)

Run individual or full checks from the repo root:

- `make test` — Runs `backend` (`pytest --cov` with `fail_under = 85`) and `web` (`vitest run --coverage` with line threshold `70%`).
- `make lint` — Runs `ruff check .` (incl. `C90` max-complexity `10`) and `eslint` (strict `complexity <= 10`, `max-lines <= 400`, `jsx-a11y`).
- `make typecheck` — Runs `mypy baymax` (`strict` on `core/`, `api/`, `vision/`) and `tsc --noEmit` (`strict` + `noUncheckedIndexedAccess`).
- `make format-check` — Verifies `ruff format --check` and `prettier --check`.
- `make check` — Runs lint, typecheck, format-check, tests, and `next build`.

## Code & Safety Conventions

- **Safety contract (`docs/04-PERSONA-AND-SAFETY.md`):** Never bypass `safety_filter.py`, crossing describe-and-decline rules, food/medicine disclaimers, or raw-coordinate suppression in logs/events.
- **No secrets or large binaries in git:** Never commit `.env` or downloaded MediaPipe binaries (`scripts/fetch-mediapipe-assets.mjs` populates them locally).
- **Small, typed modules:** Keep Python cyclomatic complexity `<= 10`, TypeScript complexity `<= 10`, no `any`, and no raw `print` / debug `console.log`.
