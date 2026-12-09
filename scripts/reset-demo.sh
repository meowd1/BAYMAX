#!/usr/bin/env bash
set -euo pipefail
rm -f backend/baymax.db backend/baymax.db-wal backend/baymax.db-shm
echo "Demo database cleared. Restart uvicorn/worker to re-migrate clean DB."
