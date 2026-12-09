#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

(cd "$ROOT_DIR/backend" && uv run uvicorn baymax.api.main:app --port 8000 --reload) &
(cd "$ROOT_DIR/backend" && uv run python -m baymax.agent.worker dev) &
(cd "$ROOT_DIR/web" && npm run dev) &

wait
